import { test as base } from "@playwright/test";
import { coverageReport, e2eCoverageEnabled } from "./coverage-report.js";

// Drop-in replacement for @playwright/test's `test` that records browser JavaScript coverage when
// DAYMARK_E2E_COVERAGE=1. Without that flag it adds nothing to a normal E2E run.
export const test = base.extend({
  browserCoverage: [async ({ page, browserName }, use) => {
    if (!e2eCoverageEnabled || browserName !== "chromium") {
      await use();
      return;
    }
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await use();
    const coverage = await page.coverage.stopJSCoverage();
    await coverageReport().add(coverage);
  }, { auto: true }],
});

export { expect } from "@playwright/test";
