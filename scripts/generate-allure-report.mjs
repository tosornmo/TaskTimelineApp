import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performanceHistory, writePerformanceAllure } from "./performance-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ANALYTICS = /\s*<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js[^"]*"><\/script>\s*<script>[\s\S]*?gtag\('config'[\s\S]*?<\/script>/g;

export async function mergePerformanceResults(root) {
  const history = performanceHistory(root);
  const latest = history.at(-1);
  if (!latest) return;
  const source = path.join(root, "performance-results", latest.id, "allure-results");
  if (!existsSync(source)) await writePerformanceAllure(latest, path.dirname(source), { history });
  const target = path.join(root, "allure-results");
  mkdirSync(target, { recursive: true });
  for (const file of readdirSync(target).filter((name) => name.startsWith("performance-"))) rmSync(path.join(target, file));
  for (const file of readdirSync(source)) {
    if (!/^performance-[a-f0-9]{32}-[\w.-]+$/.test(file) || !statSync(path.join(source, file)).isFile()) throw new Error(`Invalid performance Allure file: ${file}`);
    copyFileSync(path.join(source, file), path.join(target, file));
  }
}

export function stripAnalytics(directory) {
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) stripAnalytics(file);
    else if (name.endsWith(".html")) {
      const html = readFileSync(file, "utf8");
      const stripped = html.replace(ANALYTICS, "");
      if (stripped !== html) writeFileSync(file, stripped);
    }
  }
}

export function assertInactiveRun(lock, label, ownerPid) {
  if (!existsSync(lock)) return;
  const pid = Number(readFileSync(lock, "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Invalid ${label} lock.`);
  if (pid === ownerPid) return;
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === "ESRCH") return; throw error; }
  throw new Error(`${label} is active. Wait before sharing Allure results.`);
}

export async function generateAllureReport({ cwd = root } = {}) {
  const lock = path.join(cwd, ".daymark-control", "allure.lock");
  mkdirSync(path.dirname(lock), { recursive: true });
  if (existsSync(lock)) {
    assertInactiveRun(lock, "Allure report generation");
    rmSync(lock);
  }
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    assertInactiveRun(path.join(cwd, ".daymark-control", "test.lock"), "Ordinary tests", process.pid);
    assertInactiveRun(path.join(cwd, ".daymark-control", "performance.lock"), "Performance tests", process.pid);
    await mergePerformanceResults(cwd);
    const generated = spawnSync(process.execPath, [path.join(cwd, "node_modules/allure/cli.js"), "generate", "allure-results", "--clean"], { cwd, stdio: "inherit" });
    if (generated.error) throw generated.error;
    if (generated.status !== 0) throw new Error(`Allure report generation failed (${generated.status ?? generated.signal}).`);
    stripAnalytics(path.join(cwd, "allure-report"));
  } finally {
    rmSync(lock);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await generateAllureReport(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
