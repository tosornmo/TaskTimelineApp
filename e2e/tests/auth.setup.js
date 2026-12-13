import { mkdirSync } from "node:fs";
import { expect, test as setup } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { AUTH_FILE, DEMO_ADMIN, recordTransition, WORKSPACE } from "../support/daymark.js";
import { auth, shell } from "../support/objects.js";

setup("sign in as Ava and select the Northwind workspace", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Authentication");
  await allure.layer("e2e");
  await allure.severity("blocker");
  await page.goto("/");
  const login = auth(page);
  await login.inpEmail.fill(DEMO_ADMIN.email);
  await login.inpPassword.fill(DEMO_ADMIN.password);
  const workspaceSelect = shell(page).selWorkspace;
  await recordTransition("Sign in", {
    read: async () => ({ signIn: await login.btnSignIn.isVisible(), workspace: await workspaceSelect.isVisible() }),
    before: { signIn: true, workspace: false },
    action: () => login.btnSignIn.click(),
    after: { signIn: false, workspace: true },
  });
  await expect(workspaceSelect, "Successful sign-in should display the workspace selector").toBeVisible();
  await workspaceSelect.selectOption({ label: WORKSPACE });
  await expect(workspaceSelect.locator("option:checked"), "The selected workspace should be Northwind Operations").toHaveText(WORKSPACE);
  await page.waitForFunction(() => localStorage.getItem("daymark-team-id") !== null, null, { timeout: 10_000 });

  mkdirSync("e2e/.auth", { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
});
