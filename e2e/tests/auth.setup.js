import { mkdirSync } from "node:fs";
import { expect, test as setup } from "@playwright/test";
import * as allure from "allure-js-commons";
import { AUTH_FILE, DEMO_ADMIN, WORKSPACE } from "../support/daymark.js";

setup("sign in as Ava and select the Northwind workspace", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Authentication");
  await allure.layer("e2e");
  await allure.severity("blocker");
  await page.goto("/");
  await page.getByLabel("Email address").fill(DEMO_ADMIN.email);
  await page.getByLabel("Password").fill(DEMO_ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  const workspaceSelect = page.getByLabel("Select workspace");
  await expect(workspaceSelect).toBeVisible();
  await workspaceSelect.selectOption({ label: WORKSPACE });
  await expect(workspaceSelect.locator("option:checked")).toHaveText(WORKSPACE);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("daymark-team-id"))).not.toBeNull();

  mkdirSync("e2e/.auth", { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
});
