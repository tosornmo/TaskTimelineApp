import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as allure from "allure-js-commons";
import { shell, taskDialog, taskRow, tasks } from "./objects.js";

export { field } from "./objects.js";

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
      expect(response.ok(), `Searching tasks should succeed; received HTTP ${response.status()}`).toBeTruthy();
      return response.json();
    },
    async getTask(id) {
      return request.get(`/api/tasks/${id}`, { headers });
    },
    async effortEntries(id) {
      const response = await request.get(`/api/tasks/${id}/effort`, { headers });
      expect(response.ok(), `Fetching effort entries should succeed; received HTTP ${response.status()}`).toBeTruthy();
      return response.json();
    },
  };
}

export function isoDate(daysFromToday) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

export async function openTasksPage(page) {
  await page.goto("/#tasks");
  await expect(shell(page).selWorkspace.locator("option:checked"), "The task list should use the selected workspace").toHaveText(WORKSPACE);
  await expect(tasks(page).inpSearch, "The task search should be visible").toBeVisible();
}

/** Searches across everyone in the workspace and returns the matching task row. */
export async function findTaskRow(page, title) {
  const obj = tasks(page);
  await obj.btnEveryone.click();
  await obj.inpSearch.fill(title);
  return obj.rowTask(title);
}

export async function openTask(page, title) {
  return test.step("Find and open the task", async () => {
    const row = await findTaskRow(page, title);
    await expect(row, `Exactly one task named "${title}" should be found`).toHaveCount(1);
    await taskRow(row, title).btnOpen.click();
    const dialog = taskDialog(page).dlg;
    await expect(dialog, `Opening "${title}" should display its task dialog`).toBeVisible();
    return { row, dialog };
  });
}

export async function attachScreenshot(page, name) {
  await allure.attachment(name, await page.screenshot({ fullPage: false }), "image/png");
}
