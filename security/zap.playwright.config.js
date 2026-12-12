import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { pythonExecutable } from "../scripts/python.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const database = process.env.ZAP_DATABASE_NAME;
if (!/^daymark-zap-[0-9a-f]{32}\.db$/.test(database || "")) {
  throw new Error("Run this configuration through npm run security:zap.");
}

export default defineConfig({
  testDir: "./tests",
  testMatch: "zap.spec.js",
  outputDir: "../security-results/playwright",
  reporter: [["list"]],
  timeout: 60_000,
  workers: 1,
  retries: 0,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://host.docker.internal:5191",
    proxy: { server: "http://127.0.0.1:8098" },
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: [
    {
      name: "security-api",
      cwd: root,
      command: `"${pythonExecutable()}" e2e/start_api.py --port 8101 --database-name ${database}`,
      url: "http://127.0.0.1:8101/api/health",
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      name: "security-web",
      cwd: root,
      command: "npx vite --host 0.0.0.0 --port 5191 --strictPort --bypass-lock",
      url: "http://127.0.0.1:5191",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        DAYMARK_API_URL: "http://127.0.0.1:8101",
        __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: "host.docker.internal",
      },
    },
  ],
});
