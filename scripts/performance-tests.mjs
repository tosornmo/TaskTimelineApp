import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { DEMO_ADMIN, isoDate, waitForValue, WORKSPACE } from "../e2e/support/daymark.js";
import { auth, board, overview, projectsDialog, projectsPage, reports, shell, taskDialog, taskRow, tasks } from "../e2e/support/objects.js";
import { pythonExecutable } from "./python.mjs";
import { distribution, networkConditions, networkProfiles, performanceOptions, summarizePerformance } from "./performance-metrics.mjs";
import { performanceHistory, writePerformanceAllure } from "./performance-report.mjs";
import { assertInactiveRun, generateAllureReport } from "./generate-allure-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseURL = "http://127.0.0.1:5192";
const expect = playwrightExpect.configure({ timeout: 30_000 });

function launch(command, args, signal) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", signal });
  const record = { child, done: false, error: null };
  record.finished = new Promise((resolve) => {
    child.once("error", (error) => { record.error = error; });
    child.once("close", (code) => { record.done = true; record.code = code; resolve(); });
  });
  return record;
}

async function ready(record, url, signal) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (record.done) throw record.error || new Error(`Performance server exited ${record.code} before becoming ready`);
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
    }
    await delay(200, undefined, { signal });
  }
  throw new Error(`Performance server did not become ready: ${url}`);
}

async function freePort(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}

async function sample(browser, profile, iteration, directory, signal) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL });
  const result = { profile, iteration, state: "running", start: Date.now(), metrics: {}, checks: [], requests: [] };
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const cdp = await context.newCDPSession(page);
  const requests = new Map();
  let cleanupHeaders;
  let projectId;
  let taskId;
  cdp.on("Network.requestWillBeSent", (event) => {
    const url = new URL(event.request.url);
    if (url.origin === baseURL && url.pathname.startsWith("/api/")) {
      requests.set(event.requestId, { path: url.pathname, method: event.request.method, start: event.timestamp });
    }
  });
  cdp.on("Network.responseReceived", (event) => {
    const request = requests.get(event.requestId);
    if (request) request.status = event.response.status;
  });
  cdp.on("Network.loadingFinished", (event) => {
    const request = requests.get(event.requestId);
    if (request) {
      result.requests.push({ path: request.path, method: request.method, status: request.status,
        durationMs: (event.timestamp - request.start) * 1000, bytes: event.encodedDataLength });
      requests.delete(event.requestId);
    }
  });
  cdp.on("Network.loadingFailed", (event) => {
    const request = requests.get(event.requestId);
    if (request) {
      result.requests.push({ path: request.path, method: request.method, error: event.errorText, canceled: Boolean(event.canceled) });
      requests.delete(event.requestId);
    }
  });
  const check = (name, before, expected, actual) => {
    const evidence = { name, before, expected, actual, expectedType: typeof expected, actualType: typeof actual,
      state: "failed" };
    result.checks.push(evidence);
    expect(actual, name).toStrictEqual(expected);
    evidence.state = "passed";
  };
  const measure = async (name, action, highlight) => {
    signal.throwIfAborted();
    const start = performance.now();
    await action();
    result.metrics[name] = performance.now() - start;
    const originalStyle = await highlight.getAttribute("style");
    await highlight.evaluate((element) => { element.style.outline = "3px solid #e87500"; element.style.outlineOffset = "3px"; });
    try {
      await page.screenshot({ path: path.join(directory, `${profile}-${iteration}-${name}.png`), fullPage: true });
    } finally {
      await highlight.evaluate((element, style) => {
        if (style === null) element.removeAttribute("style");
        else element.setAttribute("style", style);
      }, originalStyle);
    }
  };
  const loadedCount = async (locator) => {
    const { value } = await waitForValue(async () => {
      const text = await locator.textContent();
      return /^\d+$/.test(text?.trim() || "") ? Number(text) : null;
    }, (value) => Number.isSafeInteger(value));
    expect(Number.isSafeInteger(value)).toBe(true);
    return value;
  };
  try {
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", networkConditions(networkProfiles[profile]));
    await page.goto("/__performance/page");
    result.calibration = await page.evaluate(async () => {
      const timed = async (url, options) => {
        const start = performance.now();
        const response = await fetch(url, options);
        if (!response.ok) throw new Error(`Calibration returned HTTP ${response.status}`);
        const body = await response.arrayBuffer();
        return { durationMs: performance.now() - start, body };
      };
      const ping = await timed("/__performance/ping");
      const download = await timed("/__performance/download");
      const upload = await timed("/__performance/upload", { method: "POST", body: new Uint8Array(128 * 1024) });
      const uploadedBytes = JSON.parse(new TextDecoder().decode(upload.body)).bytes;
      return {
        latencyMs: ping.durationMs,
        downloadedBytes: download.body.byteLength, uploadedBytes,
        downloadMs: download.durationMs, uploadMs: upload.durationMs,
        effectiveDownloadMbps: download.body.byteLength * 8 / download.durationMs / 1000,
        effectiveUploadMbps: uploadedBytes * 8 / upload.durationMs / 1000,
      };
    });
    check("Calibration download bytes", null, 256 * 1024, result.calibration.downloadedBytes);
    check("Calibration upload bytes", null, 128 * 1024, result.calibration.uploadedBytes);

    await measure("coldLoginScreen", async () => {
      await page.goto("/");
      await expect(auth(page).inpEmail).toBeVisible();
    }, auth(page).inpEmail);
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
    const login = auth(page);
    await login.inpEmail.fill(DEMO_ADMIN.email);
    await login.inpPassword.fill(DEMO_ADMIN.password);
    const app = shell(page);
    await measure("loginToOverview", async () => {
      await login.btnSignIn.click();
      await expect(app.selWorkspace).toBeVisible();
      await app.selWorkspace.selectOption({ label: WORKSPACE });
      await loadedCount(overview(page).card("Open tasks").locator("strong"));
    }, overview(page).card("Open tasks"));
    check("Workspace selected", null, WORKSPACE, await app.selWorkspace.locator("option:checked").textContent());
    cleanupHeaders = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem("daymark-token"))}` };
    const project = `Perf ${profile} ${iteration}`;
    const title = `${project} task`;
    await app.btnProjects.click();
    await projectsPage(page).btnNewProject.click();
    const form = projectsDialog(page);
    await form.field("Project name").fill(project);
    const projectResponse = page.waitForResponse((response) => /\/api\/teams\/\d+\/projects$/.test(new URL(response.url()).pathname)
      && response.request().method() === "POST" && response.status() === 201);
    await form.btnCreate.click();
    projectId = (await (await projectResponse).json()).id;
    expect(Number.isSafeInteger(projectId)).toBe(true);
    await expect(projectsPage(page).row(project)).toBeVisible();
    await app.lnkTasks.click();
    const list = tasks(page);
    await list.btnEveryone.click();
    await list.tabScope("All").click();
    await list.inpSearch.fill(project);
    await expect(list.txtScopeCount("All")).toHaveText("0");
    const beforeCount = await loadedCount(list.txtScopeCount("All"));
    await app.btnNewTask.click();
    const task = taskDialog(page, "new");
    await task.inpTitle.fill(title);
    await task.inpStart.fill(isoDate(0));
    await task.inpDue.fill(isoDate(10));
    await task.selProject.selectOption({ label: project });
    const taskResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/tasks"
      && response.request().method() === "POST" && response.status() === 201);
    await measure("createTask", async () => {
      await task.btnSave.click();
      taskId = (await (await taskResponse).json()).id;
      expect(Number.isSafeInteger(taskId)).toBe(true);
      await expect(task.dlg).toBeHidden();
      await expect(list.txtScopeCount("All")).toHaveText("1");
      await expect(list.rowTask(title)).toHaveCount(1);
    }, list.rowTask(title));
    check("Task creation +1", beforeCount, beforeCount + 1, await loadedCount(list.txtScopeCount("All")));
    const searchCount = await loadedCount(list.txtScopeCount("All"));
    await measure("taskSearch", async () => {
      const response = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/tasks/summary" && url.searchParams.get("q") === title && response.ok();
      });
      await list.inpSearch.fill(title);
      await response;
      await expect(list.rowTask(title)).toHaveCount(1);
    }, list.rowTask(title));
    check("Search preserves matching task count", searchCount, searchCount, await loadedCount(list.txtScopeCount("All")));
    const view = board(page);
    await measure("boardReady", async () => {
      await app.lnkBoard.click();
      await view.secProject(project).getByRole("button", { name: project, exact: true }).click();
      await expect(view.txtColumnCount("Open", project)).toHaveText("1");
    }, view.txtColumnCount("Open", project));
    const beforeOpen = await loadedCount(view.txtColumnCount("Open", project));
    const beforeDone = await loadedCount(view.txtColumnCount("Completed", project));
    await measure("moveTask", async () => {
      await view.selStatus(title).selectOption("Completed");
      await expect(view.msgStatus).toContainText(`${title} moved to Completed`);
      await expect(view.txtColumnCount("Open", project)).toHaveText("0");
      await expect(view.txtColumnCount("Completed", project)).toHaveText("1");
    }, view.txtColumnCount("Completed", project));
    check("Move decreases Open", beforeOpen, beforeOpen - 1, await loadedCount(view.txtColumnCount("Open", project)));
    check("Move increases Completed", beforeDone, beforeDone + 1, await loadedCount(view.txtColumnCount("Completed", project)));
    const report = reports(page);
    await measure("reportsReady", async () => {
      await app.lnkReports.click();
      await loadedCount(report.metric("Total tasks").locator("strong"));
      await report.btnReport("Task status").click();
      await expect(report.rowTask(title).getByRole("cell", { name: "Completed", exact: true })).toBeVisible();
    }, report.rowTask(title));
    await app.lnkTasks.click();
    await list.btnEveryone.click();
    await list.tabScope("All").click();
    await list.inpSearch.fill(title);
    await expect(list.rowTask(title)).toHaveCount(1);
    check("Completed status remains consistent", "Open", "Completed", await taskRow(list.rowTask(title), title).txtStatus.textContent());
    check("All tasks preserved after move", 1, 1, await loadedCount(list.txtScopeCount("All")));
    await expect(list.txtScopeCount("Done")).toHaveText("1");
    check("Done tasks after move", 0, 1, await loadedCount(list.txtScopeCount("Done")));
    const failures = result.requests.filter((request) => request.status >= 400 || (request.error && !request.canceled)).length;
    check("No failed API requests", null, 0, failures);
    result.state = "passed";
  } catch (error) {
    result.state = "failed";
    result.error = error.message;
  } finally {
    try {
      if (taskId !== undefined) {
        const deleted = await context.request.delete(`/api/tasks/${taskId}`, { headers: cleanupHeaders });
        check("Cleanup task", taskId, 204, deleted.status());
      }
      if (projectId !== undefined) {
        const deleted = await context.request.delete(`/api/projects/${projectId}`, { headers: cleanupHeaders });
        check("Cleanup project", projectId, 204, deleted.status());
      }
    } catch (error) {
      result.state = "failed";
      result.error = `${result.error ? `${result.error}; ` : ""}Sample cleanup failed: ${error.message}`;
    } finally {
      await context.close();
    }
    const timings = result.requests.filter((request) => request.durationMs !== undefined).map((request) => request.durationMs);
    result.requestSummary = {
      total: result.requests.length,
      failed: result.requests.filter((request) => request.status >= 400 || (request.error && !request.canceled)).length,
      canceled: result.requests.filter((request) => request.canceled).length,
      timings: timings.length ? distribution(timings) : null,
    };
    result.stop = Date.now();
  }
  return result;
}

export function performanceHtml(result) {
  const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  return `<!doctype html><meta charset="utf-8"><title>Performance report</title>
<style>body{font:15px system-ui;max-width:1100px;margin:30px auto}table{border-collapse:collapse}td,th{padding:10px;border:1px solid #ccc}</style>
<h1>Performance: ${escape(result.state)}</h1><p>Browser bandwidth/latency emulation. No jitter or load testing. Timing is report-only; correctness failures fail the run.
Small samples make p95 exploratory. Cold login screen has cache disabled; later actions use a warm browser.</p>
<p>${escape(result.error || "")}</p><a href="summary.json">Download raw measurements and correctness evidence</a>
<h2>Action-to-ready timings (milliseconds)</h2><table><tr><th>Profile</th><th>Journey</th><th>Samples</th><th>Median</th><th>p95</th><th>Baseline delta</th></tr>
${result.summaries.map((row) => `<tr>${[row.profile, row.metric, row.samples, row.medianMs.toFixed(1), row.p95Ms.toFixed(1), row.deltaMs?.toFixed(1) ?? "n/a"].map((value) => `<td>${escape(value)}</td>`).join("")}</tr>`).join("")}</table>
<h2>Configured conditions and measured calibration</h2><pre>${escape(JSON.stringify(result.conditions, null, 2))}</pre>
${result.samples.map((sample) => `<h3>${escape(sample.profile)} / ${sample.iteration}: ${sample.state}</h3>
<pre>${escape(JSON.stringify({ calibration: sample.calibration, apiRequests: sample.requestSummary, checks: sample.checks, error: sample.error }, null, 2))}</pre>
${Object.keys(sample.metrics).map((metric) => `<a href="${sample.profile}-${sample.iteration}-${metric}.png">${escape(metric)} screenshot</a> `).join("")}`).join("")}`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 2) throw new Error("Usage: npm run test:performance -- [all|baseline|constrained|slow] [3-20 repeats]");
  const profile = args[0] ?? process.env.PERFORMANCE_PROFILE ?? "all";
  const options = performanceOptions(profile, args[1] ?? process.env.PERFORMANCE_REPEATS);
  assertInactiveRun(path.join(root, ".daymark-control", "test.lock"), "Ordinary tests");
  const id = randomUUID().replaceAll("-", "");
  const directory = path.join(root, "performance-results", id);
  const database = `daymark-perf-${id}.db`;
  const lock = path.join(root, ".daymark-control", "performance.lock");
  mkdirSync(path.dirname(lock), { recursive: true });
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8"));
    if (!Number.isInteger(pid) || pid <= 0) throw new Error("Invalid performance lock; inspect .daymark-control/performance.lock.");
    let active = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") active = false; else throw error; }
    if (active) throw new Error("Another performance run is active.");
    unlinkSync(lock);
  }
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    assertInactiveRun(path.join(root, ".daymark-control", "test.lock"), "Ordinary tests");
    assertInactiveRun(path.join(root, ".daymark-control", "allure.lock"), "Allure report generation");
  } catch (error) {
    unlinkSync(lock);
    throw error;
  }
  mkdirSync(directory, { recursive: true });
  const result = { id, state: "running", pid: process.pid, startedAt: new Date().toISOString(),
    context: { profile, profiles: options.profiles, repeats: options.repeats },
    conditions: Object.fromEntries(options.profiles.map((profile) => [profile, networkProfiles[profile]])),
    total: options.profiles.length * options.repeats, completed: 0, samples: [], summaries: [] };
  const save = () => {
    result.summaries = summarizePerformance(result.samples);
    for (const [name, contents] of [["report.html", performanceHtml(result)], ["summary.json", JSON.stringify(result, null, 2)]]) {
      writeFileSync(path.join(directory, `${name}.tmp`), contents);
      renameSync(path.join(directory, `${name}.tmp`), path.join(directory, name));
    }
  };
  const abort = new AbortController();
  const processes = [];
  let browser;
  const interrupt = () => {
    abort.abort(new Error("Performance run interrupted"));
    if (browser) browser.close().catch((error) => console.error(`Unable to close performance browser: ${error.message}`));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  save();
  try {
    await freePort(8102);
    await freePort(5192);
    const build = launch(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", path.join(directory, "dist")], abort.signal);
    await build.finished;
    if (build.code !== 0) throw build.error || new Error("Performance production build failed.");
    const api = launch(pythonExecutable(), ["e2e/start_api.py", "--port", "8102", "--database-name", database], abort.signal);
    processes.push(api);
    await ready(api, "http://127.0.0.1:8102/api/health", abort.signal);
    const web = launch(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--config", "performance/vite.config.js",
      "--outDir", path.join(directory, "dist"), "--host", "127.0.0.1", "--port", "5192", "--strictPort"], abort.signal);
    processes.push(web);
    await ready(web, baseURL, abort.signal);
    browser = await chromium.launch();
    for (const profile of options.profiles) {
      for (let iteration = 1; iteration <= options.repeats; iteration++) {
        const measured = await sample(browser, profile, iteration, directory, abort.signal);
        result.samples.push(measured);
        result.completed++;
        save();
        console.log(`[${profile} ${iteration}/${options.repeats}] ${measured.state}: ${JSON.stringify(measured.metrics)}`);
        if (measured.state !== "passed") throw new Error(measured.error);
      }
    }
    result.state = "passed";
  } catch (error) {
    result.state = "failed";
    result.error = error.message;
    process.exitCode = 1;
    console.error(`Performance tests failed: ${error.message}`);
  } finally {
    try {
      if (browser) await browser.close();
      for (const record of processes.reverse()) {
        if (!record.done) record.child.kill("SIGTERM");
        await record.finished;
      }
      for (const suffix of ["", "-journal", "-wal", "-shm"]) await rm(path.join(root, "e2e", ".data", database + suffix), { force: true });
      await rm(path.join(directory, "dist"), { recursive: true, force: true });
    } catch (error) {
      result.state = "failed";
      result.error = `Performance cleanup failed: ${error.message}`;
      process.exitCode = 1;
      console.error(result.error);
    } finally {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
      result.finishedAt = new Date().toISOString();
      let graphImages;
      try {
        save();
        graphImages = await writePerformanceAllure(result, directory, { history: performanceHistory(root) });
        await generateAllureReport();
        console.log(`Allure Performance suite: ${path.join(root, "allure-report", "awesome", "index.html")}`);
      } catch (error) {
        result.state = "failed";
        result.error = `${result.error ? `${result.error}; ` : ""}Performance reporting failed: ${error.message}`;
        process.exitCode = 1;
        console.error(result.error);
        save();
        if (graphImages) await writePerformanceAllure(result, directory, { history: performanceHistory(root), render: async () => graphImages });
      } finally {
        unlinkSync(lock);
      }
      console.log(`Performance report: ${path.join(directory, "report.html")}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
