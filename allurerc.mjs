import { defineConfig } from "allure";

export default defineConfig({
  name: "Daymark tests",
  output: "./allure-report",
  // Keeps one line per run so the report can draw trend charts across runs.
  historyPath: "./allure-history.jsonl",
  plugins: {
    awesome: {
      options: {
        reportName: "Daymark tests",
        reportLanguage: "en",
        groupBy: ["epic", "feature", "story"],
      },
    },
    dashboard: {
      options: {
        reportName: "Daymark test dashboard",
        reportLanguage: "en",
      },
    },
  },
});
