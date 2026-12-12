import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createControlPanel } from "../control-panel.mjs";

async function fixture(t, overrides = {}, options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "daymark-control-"));
  const idle = { command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] };
  const success = { command: process.execPath, args: ["-e", "console.log('Operation complete')"] };
  const panel = createControlPanel({
    root, port: 0,
    commands: { api: idle, web: idle, worker: idle, build: success, tests: success, ...overrides },
    securityProbe: async () => ({ available: false, platform: "win32", reason: "Docker is not running." }),
    ...options,
  });
  const port = await panel.listen();
  t.after(async () => { await panel.close(); rmSync(root, { recursive: true, force: true }); });
  return { panel, root, url: `http://127.0.0.1:${port}` };
}

test("panel starts, rebuilds and stops only its managed services", async (t) => {
  const { panel } = await fixture(t);
  await panel.action("start");
  let state = await panel.snapshot();
  assert.ok(state.services.api.pid, "Starting services should create an API process");
  const oldPid = state.services.api.pid;
  await panel.action("rebuild");
  state = await panel.snapshot();
  assert.notEqual(state.services.api.pid, oldPid, "A successful rebuild should restart services");
  assert.equal(state.services.build.state, "finished", "The build should finish successfully");
  await panel.action("stop");
  state = await panel.snapshot();
  for (const name of ["api", "web", "worker"]) assert.equal(state.services[name].state, "stopped", `${name} should stop`);
});

test("a failed rebuild keeps the existing services running and reports failure", async (t) => {
  const { panel } = await fixture(t, { build: { command: process.execPath, args: ["-e", "process.exit(2)"] } });
  await panel.action("start");
  const before = await panel.snapshot();
  await assert.rejects(panel.action("rebuild"), /Build failed/);
  const after = await panel.snapshot();
  assert.equal(after.services.api.pid, before.services.api.pid, "A failed build should not replace the API process");
  assert.equal(after.services.build.exitCode, 2, "The build exit code should be retained");
});

test("actions require a local control token and reject concurrent or unknown operations", async (t) => {
  const { panel, url } = await fixture(t, { tests: { command: process.execPath, args: ["-e", "setTimeout(() => {}, 200)"] } });
  const html = await (await fetch(url)).text();
  const token = html.match(/const token = "([a-f0-9]+)"/)[1];
  assert.equal((await fetch(`${url}/api/actions/start`, { method: "POST" })).status, 403, "Missing control tokens should be rejected");
  const headers = { "X-Control-Token": token };
  assert.equal((await fetch(`${url}/api/actions/start`, { method: "POST", headers: { ...headers, Origin: "https://example.com" } })).status, 403, "Cross-origin actions should be rejected");
  assert.equal((await fetch(`${url}/api/actions/arbitrary`, { method: "POST", headers })).status, 404, "Unknown commands should be rejected");
  const run = panel.action("tests");
  assert.equal((await fetch(`${url}/api/actions/stop`, { method: "POST", headers })).status, 409, "Concurrent operations should be rejected");
  await run;
  assert.equal((await fetch(`${url}/api/status`)).status, 200, "The panel should remain responsive");
});

test("test failures retain exit codes and logs and leave controls available", async (t) => {
  const { panel } = await fixture(t, { tests: { command: process.execPath, args: ["-e", "console.error('Expected Open; received Closed'); process.exit(1)"] } });
  await assert.rejects(panel.action("tests"), /Tests or report generation failed/);
  const state = await panel.snapshot();
  assert.equal(state.operation, null, "A failed run should release the operation lock");
  assert.equal(state.services.tests.state, "failed");
  assert.equal(state.services.tests.exitCode, 1);
  assert.ok(state.logs.some((log) => log.text.includes("Expected Open; received Closed")), "The failure details should remain in the logs");
});

test("the panel serves saved test status and Allure files without exposing workspace files", async (t) => {
  const { root, url } = await fixture(t);
  mkdirSync(path.join(root, "allure-report"));
  writeFileSync(path.join(root, "allure-report", "index.html"), "<h1>Test report</h1>");
  mkdirSync(path.join(root, "allure-report", "dashboard"));
  writeFileSync(path.join(root, "allure-report", "dashboard", "index.html"), "<h1>Dashboard</h1>");
  writeFileSync(path.join(root, "allure-report", "dashboard", "summary.json"), JSON.stringify({ passed: 81 }));
  mkdirSync(path.join(root, ".daymark-control"));
  writeFileSync(path.join(root, ".daymark-control", "test-status.json"), JSON.stringify({ state: "passed", suites: {} }));
  const status = await (await fetch(`${url}/api/status`)).json();
  assert.equal(status.testStatus.state, "passed", "Previous test status should survive panel restarts");
  assert.equal(await (await fetch(`${url}/reports/`)).text(), "<h1>Test report</h1>");
  assert.equal(await (await fetch(`${url}/index.html`)).text(), "<h1>Test report</h1>");
  assert.equal(await (await fetch(`${url}/dashboard/`)).text(), "<h1>Dashboard</h1>");
  assert.deepEqual(await (await fetch(`${url}/dashboard/summary.json`)).json(), { passed: 81 }, "Allure JSON assets must be served unchanged");
  assert.match((await fetch(`${url}/`)).headers.get("content-security-policy"), /connect-src 'self'/, "Report pages should block external telemetry");
  assert.equal((await fetch(`${url}/reports/%2e%2e%2fpackage.json`)).status, 403, "Encoded traversal should be rejected");
  assert.equal((await fetch(`${url}/package.json`)).status, 404, "Workspace files should not be served");
});

test("an externally running service is reported but never adopted or stopped", async (t) => {
  const { createServer } = await import("node:http");
  const external = createServer((_req, res) => res.end("ok")).listen(0, "127.0.0.1");
  await once(external, "listening");
  t.after(() => new Promise((resolve) => external.close(resolve)));
  const externalUrl = `http://127.0.0.1:${external.address().port}`;
  const { panel } = await fixture(t, { api: { command: process.execPath, args: [], url: externalUrl } });
  await assert.rejects(panel.action("start"), /outside this panel/);
  assert.equal((await panel.snapshot()).services.api.state, "external");
  await panel.action("stop");
  assert.equal((await fetch(externalUrl)).status, 200, "Stopping managed services must leave external services alone");
});

test("a saved running result without a live runner is shown as interrupted", async (t) => {
  const { root, panel } = await fixture(t);
  mkdirSync(path.join(root, ".daymark-control"));
  writeFileSync(path.join(root, ".daymark-control", "test-status.json"), JSON.stringify({ state: "running", suites: {} }));
  assert.equal((await panel.snapshot()).testStatus.state, "interrupted", "An abandoned run must not appear to be active");
});

test("Windows security actions are unavailable without Docker and never affect ordinary tests", async (t) => {
  const { panel, url, root } = await fixture(t);
  const html = await (await fetch(url)).text();
  const token = html.match(/const token = "([a-f0-9]+)"/)[1];
  const before = await panel.snapshot();
  assert.equal(before.security.docker.available, false);
  for (const name of ["sonar-start", "sonar-stop", "sonar-scan", "zap"]) {
    const response = await fetch(`${url}/api/actions/${name}`, { method: "POST", headers: { "X-Control-Token": token } });
    assert.equal(response.status, 503, `${name} should be rejected without Docker`);
    assert.equal((await response.json()).error, "Docker is not running.");
  }
  await assert.rejects(panel.action("zap"), /Docker is not running/);
  assert.equal((await panel.snapshot()).services.zap.pid, undefined);
  assert.equal((await panel.snapshot()).services["sonar-start"].pid, undefined);
  await panel.action("tests");
  assert.equal((await panel.snapshot()).services.tests.state, "finished");
  assert.equal(existsSync(path.join(root, ".daymark-control", "sonar-db-password")), false);
});

test("Docker becoming ready enables Windows scans and retains failed scan status", async (t) => {
  let available = false;
  const { panel } = await fixture(t, {
    zap: { command: process.execPath, args: ["-e", "console.error('Authentication verification failed');process.exit(2)"] },
  }, {
    securityProbe: async () => ({ available, platform: "win32", reason: available ? null : "Docker is not running." }),
    sonarProbe: async () => ({ status: "UP" }),
  });
  assert.equal((await panel.snapshot()).security.docker.available, false);
  available = true;
  await assert.rejects(panel.action("zap"), /zap failed/);
  const after = await panel.snapshot();
  assert.equal(after.security.docker.available, true);
  assert.equal(after.security.sonar.ready, true);
  assert.equal(after.services.zap.exitCode, 2);
  assert.equal(after.services.zap.state, "failed");
  assert.equal(after.operation, null);
  assert.ok(after.logs.some((log) => log.text.includes("Authentication verification failed")));
});

test("Mac dashboard starts and stops SonarQube explicitly and reads persisted reports", async (t) => {
  const success = { command: process.execPath, args: ["-e", "console.log('Security operation complete')"] };
  const { panel, root, url } = await fixture(t, {
    "sonar-start": success, "sonar-stop": success, "sonar-scan": success, zap: success,
  }, {
    securityProbe: async () => ({ available: true, platform: "darwin", reason: null }),
    sonarProbe: async () => ({ status: "UP" }),
  });
  const before = await panel.snapshot();
  assert.equal(before.services["sonar-start"].state, "stopped", "Security services must not auto-start");
  await panel.action("sonar-start");
  assert.ok(readFileSync(path.join(root, ".daymark-control", "sonar-db-password"), "utf8").length >= 32);
  await panel.action("sonar-stop");
  assert.equal((await panel.snapshot()).services["sonar-stop"].state, "finished");

  const id = "a".repeat(32);
  const reportDir = path.join(root, "security-results", "zap", id);
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(path.join(reportDir, "summary.json"), JSON.stringify({ state: "passed", alerts: 3, risks: { Low: 3 } }));
  writeFileSync(path.join(reportDir, "report.html"), "<h1>Passive report</h1>");
  const state = await panel.snapshot();
  assert.equal(state.security.zap.result.alerts, 3);
  const report = await fetch(`${url}${state.security.zap.report}`);
  assert.equal(await report.text(), "<h1>Passive report</h1>");
  assert.match(report.headers.get("content-security-policy"), /^sandbox;/);
  assert.equal((await fetch(`${url}/security-reports/zap/${id}/../../.daymark-control/sonar-db-password`)).status, 403);
  assert.equal((await fetch(`${url}/security-reports/zap/${id}/summary.json`)).status, 403);
});

test("security run failure and unfinished runs survive dashboard restarts", async (t) => {
  const { panel, root } = await fixture(t);
  const directory = path.join(root, "security-results", "control");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "zap.json"), JSON.stringify({ state: "failed", exitCode: 2 }));
  writeFileSync(path.join(directory, "sonar-scan.json"), JSON.stringify({ state: "running", pid: 0 }));
  const state = await panel.snapshot();
  assert.equal(state.services.zap.state, "failed");
  assert.equal(state.services.zap.exitCode, 2);
  assert.equal(state.services["sonar-scan"].state, "interrupted");
});
