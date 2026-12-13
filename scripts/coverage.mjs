import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pythonExecutable } from "./python.mjs";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The Sonar scanner runs in Docker with the repository mounted elsewhere, so report paths must be repository-relative.
export function relativeLcov(lcov, root) {
  const prefix = path.resolve(root) + path.sep;
  return lcov.replace(/^SF:(.*)$/gm, (line, file) => {
    const resolved = path.resolve(file);
    return resolved.startsWith(prefix) ? `SF:${path.relative(root, resolved).split(path.sep).join("/")}` : line;
  });
}

function run(command, args, root, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} ${args.slice(0, 2).join(" ")} failed (exit ${result.status ?? result.signal})`);
}

export async function generateCoverage(root = defaultRoot, { e2e = true } = {}) {
  const output = path.join(root, "coverage");
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });

  const lcov = path.join(output, "lcov.info");
  const tests = ["frontend/tests", "scripts/tests"].flatMap((directory) =>
    readdirSync(path.join(root, directory)).filter((file) => /\.test\.m?js$/.test(file)).sort()
      .map((file) => `${directory}/${file}`));
  run(process.execPath, [
    "--test", "--experimental-test-coverage",
    "--test-coverage-include=frontend/src/**", "--test-coverage-include=scripts/**",
    "--test-coverage-exclude=scripts/tests/**",
    "--test-reporter=dot", "--test-reporter-destination=stdout",
    "--test-reporter=lcov", `--test-reporter-destination=${lcov}`,
    ...tests,
  ], root);
  writeFileSync(lcov, relativeLcov(readFileSync(lcov, "utf8"), root));

  const python = pythonExecutable();
  const rcfile = `--rcfile=${path.join(root, ".coveragerc")}`;
  run(python, ["-m", "coverage", "run", rcfile, "--parallel-mode", "-m", "pytest", "-q", "-p", "no:cacheprovider"], root);

  // The browser suite exercises the React UI and the API together; see e2e/support/coverage.js and playwright.config.js.
  let e2eLcov = null;
  if (e2e) {
    run(process.execPath, [path.join(root, "node_modules", "@playwright", "test", "cli.js"), "test"], root,
      { ...process.env, DAYMARK_E2E_COVERAGE: "1" });
    const { coverageReport } = await import("../e2e/support/coverage-report.js");
    await coverageReport({ logging: "error" }).generate();
    e2eLcov = path.join(output, "e2e", "lcov.info");
    writeFileSync(e2eLcov, relativeLcov(readFileSync(e2eLcov, "utf8"), root));
  }

  run(python, ["-m", "coverage", "combine", rcfile, "--quiet"], root);
  run(python, ["-m", "coverage", "xml", rcfile, "-o", path.join(output, "python.xml")], root);
  return { lcov, e2eLcov, python: path.join(output, "python.xml") };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const reports = await generateCoverage(defaultRoot, { e2e: !process.argv.includes("--unit-only") });
    const files = [reports.lcov, reports.e2eLcov, reports.python].filter(Boolean).map((file) => path.relative(defaultRoot, file));
    console.log(`Coverage reports: ${files.join(", ")}`);
  } catch (error) {
    console.error(`Coverage failed: ${error.message}`);
    process.exitCode = 1;
  }
}
