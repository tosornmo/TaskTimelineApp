// Runs every test suite and collects the results in one Allure report:
//   1. Frontend unit tests  (node --test)   -> layer "unit"
//   2. Backend API tests    (pytest)        -> layer "integration"
//   3. UI end-to-end tests  (Playwright)    -> layer "e2e"
// All suites run even if an earlier one fails; the exit code is non-zero if any failed.
// Extra arguments are passed to Playwright, e.g. `npm run test:all -- --headed`.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pythonExecutable } from "./python.mjs";

const RESULTS_DIR = "allure-results";
const REPORT_DIR = "allure-report";
const IS_WIN = process.platform === "win32";

function run(label, command, args, env = {}) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(command, args, { stdio: "inherit", shell: IS_WIN, env: { ...process.env, ...env } });
  if (result.error) console.error(result.error.message);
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
const python = pythonExecutable();
const outcomes = {};

outcomes["Frontend unit tests"] = run("Frontend unit tests", "node", [
  "--test",
  "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=./scripts/allure-node-reporter.mjs", "--test-reporter-destination=stdout",
  ...readdirSync("frontend/tests").filter((name) => name.endsWith(".test.js")).map((name) => path.join("frontend", "tests", name)),
], { ALLURE_RESULTS_DIR: RESULTS_DIR });

if (spawnSync(python, ["-c", "import pytest, allure_pytest"]).status !== 0) {
  console.error(`\n${python} is missing pytest/allure-pytest. Run: pip install -r backend/requirements-dev.txt`);
  outcomes["Backend API tests"] = false;
} else {
  outcomes["Backend API tests"] = run("Backend API tests", python, ["-m", "pytest", `--alluredir=${RESULTS_DIR}`]);
}

outcomes["UI end-to-end tests"] = run("UI end-to-end tests", "npx", ["playwright", "test", ...process.argv.slice(2)]);

console.log("\n=== Allure report ===");
const generated = run("Generating Allure report", "npx", ["allure", "generate", RESULTS_DIR]);
stripAnalytics(REPORT_DIR);

console.log("\n=== Summary ===");
for (const [suite, passed] of Object.entries(outcomes)) console.log(`${passed ? "PASS" : "FAIL"}  ${suite}`);
if (generated) console.log(`\nReport: ${path.resolve(REPORT_DIR, "index.html")}  (open with: npm run allure:open)`);
process.exit(Object.values(outcomes).every(Boolean) && generated ? 0 : 1);
