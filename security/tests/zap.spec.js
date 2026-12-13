import { expect, test } from "@playwright/test";
import { DEMO_ADMIN, WORKSPACE } from "../../e2e/support/daymark.js";
import { auth, board, overview, reports, shell, tasks } from "../../e2e/support/objects.js";

test("visit authenticated workspace pages through the passive proxy", async ({ page }) => {
  const violations = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://host.docker.internal:5191"
      ? route.continue()
      : route.abort("blockedbyclient")
  );
  await page.goto("/");
  const login = auth(page);
  await login.inpEmail.fill(DEMO_ADMIN.email);
  await login.inpPassword.fill(DEMO_ADMIN.password);
  const signedIn = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/auth/login" && response.status() === 200
  );
  await login.btnSignIn.click();
  await signedIn;
  const app = shell(page);
  await expect(app.selWorkspace).toBeVisible();
  await app.selWorkspace.selectOption({ label: WORKSPACE });

  await app.lnkOverview.click();
  await expect(overview(page).secSummary).toBeVisible();
  const summary = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/tasks/summary"
    && response.status() === 200
    && /^Bearer /.test(response.request().headers().authorization || "")
  );
  await app.lnkTasks.click();
  await expect(tasks(page).inpSearch).toBeVisible();
  await summary;
  await app.lnkBoard.click();
  await expect(board(page).grpWhose).toBeVisible();
  await app.lnkReports.click();
  await expect(reports(page).sec).toBeVisible();
  expect(violations, "The production Content-Security-Policy must not block the app").toEqual([]);
});
