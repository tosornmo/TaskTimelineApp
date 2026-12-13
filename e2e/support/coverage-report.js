import path from "node:path";
import { fileURLToPath } from "node:url";
import MCR from "monocart-coverage-reports";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const e2eCoverageEnabled = process.env.DAYMARK_E2E_COVERAGE === "1";

const servedPrefix = /^[^/]+-\d+\//;

// Vite serves frontend/ as its root. MCR passes the module-relative source ("App.jsx") or the served path
// ("127.0.0.1-5190/src/App.jsx"); both map to frontend/src/App.jsx.
export function frontendSourcePath(filePath, { distFile } = {}) {
  if (filePath.startsWith("frontend/")) return filePath;
  const served = filePath.replace(servedPrefix, "");
  if (served.startsWith("frontend/")) return served;
  if (served !== filePath || served.startsWith("src/")) return path.posix.join("frontend", served);
  // MCR maps the served file with this function too, so distFile may already start with frontend/.
  const directory = distFile ? path.posix.dirname(distFile.replace(servedPrefix, "")) : "src";
  return path.posix.join(directory.startsWith("frontend") ? "" : "frontend", directory, filePath);
}

// Shared by the per-test collector and the report step in scripts/coverage.mjs. Raw V8 data is cached on disk,
// so collection works across Playwright workers and projects.
export function coverageReport(options = {}) {
  return MCR({
    name: "Daymark E2E coverage",
    outputDir: path.join(root, "coverage", "e2e"),
    reports: [["lcovonly", { file: "lcov.info" }]],
    entryFilter: (entry) => /\/src\/.+\.jsx?(\?|$)/.test(entry.url) && !entry.url.includes("/node_modules/"),
    sourcePath: frontendSourcePath,
    ...options,
  });
}
