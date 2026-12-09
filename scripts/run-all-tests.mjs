// Runs every test suite and collects the results in one Allure report:
//   1. Frontend unit tests  (node --test)   -> layer "unit"
//   2. Backend API tests    (pytest)        -> layer "integration"
//   3. UI end-to-end tests  (Playwright)    -> layer "e2e"
// All suites run even if an earlier one fails; the exit code is non-zero if any failed.
// Extra arguments are passed to Playwright, e.g. `npm run test:all -- --headed`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pythonExecutable } from "./python.mjs";

const RESULTS_DIR = "allure-results";
const REPORT_DIR = "allure-report";
const IS_WIN = process.platform === "win32";
const STATE_DIR = ".daymark-control";
mkdirSync(STATE_DIR, { recursive: true });
const lockPath = path.join(STATE_DIR, "test.lock");
if (existsSync(lockPath)) {
  const pid = Number(readFileSync(lockPath, "utf8"));
  let active = true;
  try { process.kill(pid, 0); } catch (error) {
    if (error.code === "ESRCH") active = false;
    else throw error;
  }
  if (active) throw new Error(`Another test run is active (PID ${pid}).`);
  rmSync(lockPath);
}
writeFileSync(lockPath, String(process.pid), { flag: "wx" });
const status = {
  state: "running", startedAt: new Date().toISOString(),
  suites: Object.fromEntries(["Frontend unit tests", "Backend API tests", "UI end-to-end tests", "Generating Allure report"].map((name) => [name, { state: "pending" }])),
};
process.on("exit", () => {
  if (status.state === "running") {
    status.state = "interrupted";
    status.finishedAt = new Date().toISOString();
    saveStatus();
  }
  rmSync(lockPath, { force: true });
});

function saveStatus() {
  const target = path.join(STATE_DIR, "test-status.json");
  writeFileSync(`${target}.tmp`, JSON.stringify(status, null, 2));
  renameSync(`${target}.tmp`, target);
}

function recordSuite(label, passed) {
  const epic = { "Frontend unit tests": "Frontend", "Backend API tests": "Backend API", "UI end-to-end tests": "UI end-to-end" }[label];
  const counts = { passed: 0, failed: 0, broken: 0, skipped: 0 };
  if (epic && existsSync(RESULTS_DIR)) {
    for (const file of readdirSync(RESULTS_DIR).filter((name) => name.endsWith("-result.json"))) {
      const result = JSON.parse(readFileSync(path.join(RESULTS_DIR, file), "utf8"));
      const belongsToSuite = result.labels?.some((item) =>
        (item.name === "epic" && item.value === epic)
        || (label === "UI end-to-end tests" && item.name === "framework" && item.value === "playwright")
      );
      if (belongsToSuite && Object.hasOwn(counts, result.status)) counts[result.status]++;
    }
  }
  status.suites[label] = { state: passed ? "passed" : "failed", ...(epic ? { counts } : {}) };
  saveStatus();
}

function run(label, command, args, env = {}) {
  status.suites[label] = { state: "running" };
  saveStatus();
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(command, args, { stdio: "inherit", shell: IS_WIN, env: { ...process.env, ...env } });
  if (result.error) console.error(result.error.message);
  recordSuite(label, result.status === 0);
  return result.status === 0;
}

// Allure 3's "awesome" and "dashboard" plugins always embed a Google Analytics tag
// (ALLURE_NO_ANALYTICS only affects the classic plugin). Strip it so viewing a
// report never contacts a third party.
const ANALYTICS = /\s*<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js[^"]*"><\/script>\s*<script>[\s\S]*?gtag\('config'[\s\S]*?<\/script>/g;

function htmlFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) return htmlFiles(file);
    return name.endsWith(".html") ? [file] : [];
  });
}

function stripAnalytics(dir) {
  if (!existsSync(dir)) return;
  for (const file of htmlFiles(dir)) {
    const html = readFileSync(file, "utf8");
    const stripped = html.replace(ANALYTICS, "");
    if (stripped !== html) writeFileSync(file, stripped);
  }
}

rmSync(RESULTS_DIR, { recursive: true, force: true });
saveStatus();
const python = pythonExecutable();
const outcomes = {};

outcomes["Frontend unit tests"] = run("Frontend unit tests", "node", [
  "--test",
  "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=./scripts/allure-node-reporter.mjs", "--test-reporter-destination=stdout",
  ...readdirSync("frontend/tests").filter((name) => name.endsWith(".test.js")).map((name) => path.join("frontend", "tests", name)),
  ...readdirSync("scripts/tests").filter((name) => name.endsWith(".test.mjs")).map((name) => path.join("scripts", "tests", name)),
], { ALLURE_RESULTS_DIR: RESULTS_DIR });

if (spawnSync(python, ["-c", "import pytest, allure_pytest"]).status !== 0) {
  console.error(`\n${python} is missing pytest/allure-pytest. Run: pip install -r backend/requirements-dev.txt`);
  outcomes["Backend API tests"] = false;
  recordSuite("Backend API tests", false);
} else {
  outcomes["Backend API tests"] = run("Backend API tests", python, ["-m", "pytest", `--alluredir=${RESULTS_DIR}`]);
}

outcomes["UI end-to-end tests"] = run("UI end-to-end tests", "npx", ["playwright", "test", ...process.argv.slice(2)]);

console.log("\n=== Allure report ===");
const generated = run("Generating Allure report", "npx", ["allure", "generate", RESULTS_DIR, "--clean"]);
stripAnalytics(REPORT_DIR);

console.log("\n=== Summary ===");
for (const [suite, passed] of Object.entries(outcomes)) console.log(`${passed ? "PASS" : "FAIL"}  ${suite}`);
if (generated) console.log(`\nReport: ${path.resolve(REPORT_DIR, "index.html")}  (open with: npm run allure:open)`);
const passed = Object.values(outcomes).every(Boolean) && generated;
status.state = passed ? "passed" : "failed";
status.finishedAt = new Date().toISOString();
saveStatus();
process.exitCode = passed ? 0 : 1;
