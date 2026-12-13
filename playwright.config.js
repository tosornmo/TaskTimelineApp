import os from "node:os";
import { defineConfig, devices } from "@playwright/test";
import { pythonExecutable } from "./scripts/python.mjs";

const API_PORT = Number(process.env.E2E_API_PORT || 8100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5190);
const API_URL = `http://127.0.0.1:${API_PORT}`;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
// Set by scripts/coverage.mjs: run the API under coverage.py and keep the normal test reports untouched.
const COVERAGE = process.env.DAYMARK_E2E_COVERAGE === "1";
const API_COMMAND = COVERAGE
  ? `"${pythonExecutable()}" -m coverage run --rcfile=.coveragerc --parallel-mode e2e/start_api.py --port ${API_PORT}`
  : `"${pythonExecutable()}" e2e/start_api.py --port ${API_PORT}`;

export default defineConfig({
  testDir: "./e2e/tests",
  outputDir: COVERAGE ? "./coverage/e2e/test-results" : "./test-results",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: COVERAGE ? [["dot"]] : [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    [
      "allure-playwright",
      {
        resultsDir: "allure-results",
        detail: true,
        suiteTitle: false,
        environmentInfo: {
          app: "Daymark",
          os: `${os.platform()} ${os.release()}`,
          node: process.version,
          baseURL: WEB_URL,
          dataset: "Demo seed (3 workspaces, 20 users, 1000 tasks)",
        },
      },
    ],
  ],
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.js/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, storageState: "e2e/.auth/ava.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: [
    {
      name: "api",
      command: API_COMMAND,
      url: `${API_URL}/api/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: "pipe",
      // coverage.py writes its data file when the server exits cleanly.
      ...(COVERAGE ? { gracefulShutdown: { signal: "SIGINT", timeout: 15_000 } } : {}),
    },
    {
      name: "web",
      command: `npx vite --host 127.0.0.1 --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: WEB_URL,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { DAYMARK_API_URL: API_URL },
    },
  ],
});
