import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pythonExecutable } from "./python.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };

export function createControlPanel({ root = ROOT, commands, port = 5400 } = {}) {
  const token = randomBytes(32).toString("hex");
  const logs = [];
  const services = {};
  let operation = null;
  let lastError = null;
  let closing = false;
  const addLog = (source, text) => {
    logs.push({ time: new Date().toISOString(), source, text: text.slice(-12000) });
    if (logs.length > 300) logs.splice(0, logs.length - 300);
  };
  const definitions = commands || {
    api: { command: pythonExecutable(), args: ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", "8000"], url: "http://127.0.0.1:8000/api/health" },
    web: { command: process.execPath, args: ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5173", "--strictPort"], url: "http://127.0.0.1:5173" },
    worker: { command: pythonExecutable(), args: ["backend/run_scheduler.py"] },
    build: { command: process.execPath, args: ["node_modules/vite/bin/vite.js", "build"] },
    tests: { command: process.execPath, args: ["scripts/run-all-tests.mjs"] },
  };

  async function reachable(url) {
    try {
      return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok;
    } catch (error) {
      if (error instanceof TypeError || error.name === "TimeoutError") return false;
      throw error;
    }
  }

  function launch(name) {
    if (closing) throw new Error("The control panel is shutting down.");
    const definition = definitions[name];
    const record = { state: "starting", pid: null, exitCode: null, startedAt: new Date().toISOString() };
    services[name] = record;
    const child = spawn(definition.command, definition.args, {
      cwd: root, detached: process.platform !== "win32",
      env: { ...process.env, NO_COLOR: "1", PYTHONUNBUFFERED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    record.child = child;
    record.pid = child.pid;
    addLog(name, "Starting");
    child.stdout.on("data", (data) => addLog(name, data.toString()));
    child.stderr.on("data", (data) => addLog(name, data.toString()));
    child.once("spawn", () => { record.state = "running"; });
    child.once("error", (error) => {
      record.state = "failed";
      record.error = error.message;
      addLog(name, error.message);
    });
    record.finished = new Promise((resolve) => {
      child.once("close", (code, signal) => {
        record.exitCode = code;
        record.state = record.stopping ? "stopped" : code === 0 ? "finished" : "failed";
        record.finishedAt = new Date().toISOString();
        addLog(name, `Exited: ${code ?? signal ?? "spawn error"}`);
        resolve();
      });
    });
    return record;
  }

  async function stop(name) {
    const record = services[name];
    if (!record?.child || !["running", "starting"].includes(record.state)) return;
    record.stopping = true;
    if (process.platform === "win32") {
      await new Promise((resolve, reject) => {
        const killer = spawn("taskkill", ["/PID", String(record.pid), "/T", "/F"]);
        killer.on("error", reject);
        killer.on("close", (code) => code === 0 ? resolve() : reject(new Error(`Unable to stop ${name}: taskkill exited ${code}`)));
      });
    } else {
      try { process.kill(-record.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      const timer = setTimeout(() => {
        try { process.kill(-record.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") addLog(name, error.message); }
      }, 5000);
      try { await record.finished; } finally { clearTimeout(timer); }
    }
    await record.finished;
  }

  async function startServices() {
    for (const name of ["api", "web", "worker"]) {
      if (closing) throw new Error("The control panel is shutting down.");
      if (["running", "starting"].includes(services[name]?.state)) continue;
      if (definitions[name].url && await reachable(definitions[name].url)) {
        throw new Error(`${name} is already running outside this panel. Stop the existing service first; the panel will not terminate unowned processes.`);
      }
      launch(name);
    }
  }

  async function action(name) {
    if (closing) throw new Error("The control panel is shutting down.");
    if (operation) throw new Error(`${operation} is still running.`);
    operation = name;
    lastError = null;
    try {
      if (name === "start") await startServices();
      else if (name === "stop") await Promise.all(["api", "web", "worker"].map(stop));
      else if (name === "rebuild") {
        const build = launch("build");
        await build.finished;
        if (build.exitCode !== 0) throw new Error("Build failed. Existing services were left unchanged; check the build log.");
        await Promise.all(["api", "web", "worker"].map(stop));
        await startServices();
      } else if (name === "tests") {
        const tests = launch("tests");
        await tests.finished;
        if (tests.exitCode !== 0) throw new Error("Tests or report generation failed. See the test results and logs.");
      } else throw new Error("Unknown action.");
    } catch (error) {
      lastError = error.message;
      addLog("panel", error.message);
      throw error;
    } finally {
      operation = null;
    }
  }

  async function snapshot() {
    const state = {};
    for (const name of ["api", "web", "worker", "build", "tests"]) {
      const record = services[name];
      state[name] = record
        ? Object.fromEntries(Object.entries(record).filter(([key]) => !["child", "finished", "stopping"].includes(key)))
        : { state: "stopped" };
    }
    await Promise.all(["api", "web"].map(async (name) => {
      const ready = definitions[name].url ? await reachable(definitions[name].url) : false;
      state[name].ready = ready;
      if (ready && !["running", "starting"].includes(state[name].state)) state[name].state = "external";
    }));
    let testStatus = null;
    const statusPath = path.join(root, ".daymark-control", "test-status.json");
    if (existsSync(statusPath)) {
      try { testStatus = JSON.parse(readFileSync(statusPath, "utf8")); }
      catch (error) { addLog("panel", `Unable to read test status: ${error.message}`); }
    }
    if (testStatus?.state === "running") {
      const lockPath = path.join(root, ".daymark-control", "test.lock");
      let active = false;
      if (existsSync(lockPath)) {
        const pid = Number(readFileSync(lockPath, "utf8"));
        if (Number.isInteger(pid) && pid > 0) {
          try { process.kill(pid, 0); active = true; }
          catch (error) { if (error.code !== "ESRCH") throw error; }
        }
      }
      if (!active) testStatus = { ...testStatus, state: "interrupted" };
    }
    return { operation, lastError, services: state, testStatus, logs, reportAvailable: existsSync(path.join(root, "allure-report", "index.html")) };
  }

  const server = createServer(async (req, res) => {
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, {
        "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "connect-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; object-src 'none'",
      });
      res.end(type === "application/json" && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
    };
    const address = server.address();
    const host = `127.0.0.1:${address.port}`;
    if (req.headers.host !== host && req.headers.host !== `localhost:${address.port}`) return send(403, { error: "Local access only." });
    const pathname = new URL(req.url, `http://${host}`).pathname;
    try {
      if (req.method === "GET" && pathname === "/") {
        return send(200, readFileSync(path.join(ROOT, "scripts/control-panel.html"), "utf8").replace("__CONTROL_TOKEN__", token), "text/html");
      }
      if (req.method === "GET" && pathname === "/api/status") return send(200, await snapshot());
      if (req.method === "POST" && pathname.startsWith("/api/actions/")) {
        if (req.headers["x-control-token"] !== token || (req.headers.origin && ![`http://${host}`, `http://localhost:${address.port}`].includes(req.headers.origin))) return send(403, { error: "Invalid control token or origin." });
        const name = pathname.split("/").pop();
        if (!["start", "stop", "rebuild", "tests"].includes(name)) return send(404, { error: "Unknown action." });
        if (operation) return send(409, { error: `${operation} is still running.` });
        action(name).catch(() => { /* action records failures in the status and log. */ });
        return send(202, { accepted: name });
      }
      if (req.method === "GET" && (pathname.startsWith("/reports/") || pathname.startsWith("/awesome/") || pathname.startsWith("/dashboard/") || pathname === "/index.html")) {
        const reportRoot = path.join(root, "allure-report");
        const relative = pathname.startsWith("/reports/") ? pathname.slice("/reports/".length) : pathname.slice(1);
        let file = path.resolve(reportRoot, decodeURIComponent(relative) || "index.html");
        if (!file.startsWith(reportRoot + path.sep)) return send(403, { error: "Invalid report path." });
        if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
        if (!existsSync(file) || !statSync(file).isFile()) return send(404, { error: "No report yet. Run tests first." });
        return send(200, readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
      }
      send(404, { error: "Not found." });
    } catch (error) {
      addLog("panel", error.message);
      send(500, { error: error.message });
    }
  });

  return {
    server, action, snapshot,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
      });
      return server.address().port;
    },
    async close() {
      closing = true;
      await Promise.all(Object.keys(services).map(stop));
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const panel = createControlPanel({ port: Number(process.env.DAYMARK_CONTROL_PORT || 5400) });
  const port = await panel.listen();
  console.log(`Daymark control panel: http://127.0.0.1:${port}`);
  panel.action("start").catch((error) => console.error(error.message));
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await panel.close();
  });
}
