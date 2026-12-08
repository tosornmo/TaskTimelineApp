import { mkdirSync } from "node:fs";
import { expect, test as setup } from "@playwright/test";
import * as allure from "allure-js-commons";
import { AUTH_FILE, DEMO_ADMIN, WORKSPACE } from "../support/daymark.js";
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
  await login.btnSignIn.click();

  const workspaceSelect = shell(page).selWorkspace;
  await expect(workspaceSelect, "Successful sign-in should display the workspace selector").toBeVisible();
  await workspaceSelect.selectOption({ label: WORKSPACE });
  await expect(workspaceSelect.locator("option:checked"), "The selected workspace should be Northwind Operations").toHaveText(WORKSPACE);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("daymark-team-id")), {
    message: "The selected workspace ID should be saved in the browser",
  }).not.toBeNull();

  mkdirSync("e2e/.auth", { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
});
