import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as allure from "allure-js-commons";

export const AUTH_FILE = "e2e/.auth/ava.json";
export const DEMO_ADMIN = { email: "ava.lindqvist@daymark.example", password: "DemoPass123!", name: "Ava Lindqvist" };
export const WORKSPACE = "Northwind Operations";

export function storedSession() {
  const state = JSON.parse(readFileSync(AUTH_FILE, "utf8"));
  const values = Object.fromEntries((state.origins[0]?.localStorage || []).map((item) => [item.name, item.value]));
  return { token: values["daymark-token"], teamId: Number(values["daymark-team-id"]) };
}

/** Thin REST client that verifies UI changes against the backend as the signed-in user. */
export function daymarkApi(request) {
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  return {
    teamId,
    async findTasks(query) {
      const response = await request.get("/api/tasks", { headers, params: { team_id: teamId, q: query } });
      expect(response.ok()).toBeTruthy();
      return response.json();
    },
    async getTask(id) {
      return request.get(`/api/tasks/${id}`, { headers });
    },
    async effortEntries(id) {
      const response = await request.get(`/api/tasks/${id}/effort`, { headers });
      expect(response.ok()).toBeTruthy();
      return response.json();
    },
  };
}

/** Form controls are wrapped by their <label>, so match the label by its leading text. */
export function field(scope, labelText) {
  const escaped = labelText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope
    .locator("label")
    .filter({ hasText: new RegExp(`^\\s*${escaped}`) })
    .locator("input, select, textarea")
    .first();
}

export function isoDate(daysFromToday) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

export async function openTasksPage(page) {
  await page.goto("/#tasks");
  await expect(page.getByLabel("Select workspace").locator("option:checked")).toHaveText(WORKSPACE);
  await expect(page.getByLabel("Search tasks")).toBeVisible();
}

/** Searches across everyone in the workspace and returns the matching task row. */
export async function findTaskRow(page, title) {
  await page.getByRole("group", { name: "Whose tasks" }).getByRole("button", { name: "Everyone" }).click();
  await page.getByLabel("Search tasks").fill(title);
  return page.locator("article.task-row").filter({ has: page.getByRole("button", { name: title, exact: false }) });
}

export async function openTask(page, title) {
  return test.step("Find and open the task", async () => {
    const row = await findTaskRow(page, title);
    await expect(row).toHaveCount(1);
    await row.locator("button.task-main").click();
    const dialog = page.getByRole("dialog", { name: "Edit task" });
    await expect(dialog).toBeVisible();
    return { row, dialog };
  });
}

export async function attachScreenshot(page, name) {
  await allure.attachment(name, await page.screenshot({ fullPage: false }), "image/png");
}
