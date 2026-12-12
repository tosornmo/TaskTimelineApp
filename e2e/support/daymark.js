import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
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

// Intermediate expect.poll assertions are reported as failed steps by Allure.
export async function waitForValue(read, matches, { timeout = 10_000, interval = 100 } = {}) {
  const deadline = performance.now() + timeout;
  let value;
  do {
    value = await read();
    if (matches(value)) return { value, matched: true };
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await delay(Math.min(interval, remaining));
  } while (true);
  return { value, matched: false };
}

function valueTypes(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.map(valueTypes);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, valueTypes(item)]));
  return typeof value;
}

export async function recordTransition(name, { read, action, before: expectedBefore, after: expectedAfter }) {
  const record = {
    before: {
      expected: expectedBefore === undefined ? "measured baseline" : expectedBefore,
      expectedType: expectedBefore === undefined ? "not specified" : valueTypes(expectedBefore),
      actual: null, actualType: "not read", result: "NOT RUN",
    },
    action: "NOT RUN",
    after: { expected: null, expectedType: "not specified", actual: null, actualType: "not read", result: "NOT RUN" },
  };
  try {
    record.before.result = "FAIL";
    if (expectedBefore === undefined) {
      record.before.actual = await read();
      record.before.actualType = valueTypes(record.before.actual);
      expect(record.before.actual, `${name}: measured baseline must be defined`).not.toBeUndefined();
    } else {
      const observed = await waitForValue(read, (value) => isDeepStrictEqual(value, expectedBefore));
      record.before.actual = observed.value;
      record.before.actualType = valueTypes(observed.value);
      expect(record.before.actual, `${name}: before state`).toStrictEqual(expectedBefore);
    }
    record.before.result = expectedBefore === undefined ? "BASELINE" : "PASS";
    record.after.expected = typeof expectedAfter === "function" ? expectedAfter(record.before.actual) : expectedAfter;
    record.after.expectedType = valueTypes(record.after.expected);
    record.action = "FAIL";
    await action();
    record.action = "PASS";
    record.after.result = "FAIL";
    const observed = await waitForValue(read, (value) => isDeepStrictEqual(value, record.after.expected));
    record.after.actual = observed.value;
    record.after.actualType = valueTypes(observed.value);
    expect(record.after.actual, `${name}: after state`).toStrictEqual(record.after.expected);
    record.after.result = "PASS";
  } finally {
    const body = JSON.stringify(record, (_, value) => value === undefined ? "[undefined]" : value, 2);
    console.log(`[${name}] ${body}`);
    await test.info().attach(`${name} - before and after`, { body, contentType: "application/json" });
  }
}
