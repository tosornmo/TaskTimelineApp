import { expect, test } from "@playwright/test";
import * as allure from "allure-js-commons";
import { isoDate, storedSession, WORKSPACE } from "../support/daymark.js";
import { board, shell } from "../support/objects.js";

test.describe("Task board", () => {
  let task;
  let headers;
  let teamId;

  test.beforeEach(async ({ request }) => {
    await allure.epic("UI end-to-end");
    await allure.feature("Task board");
    await allure.layer("e2e");
    const session = storedSession();
    teamId = session.teamId;
    headers = { Authorization: `Bearer ${session.token}` };
    const response = await request.post(`/api/tasks?team_id=${teamId}`, {
      headers,
      data: { title: `Board test ${Date.now()}`, start_date: isoDate(0), due_date: isoDate(10), status: "Open" },
    });
    expect(response.status(), await response.text()).toBe(201);
    task = await response.json();
  });

  test.afterEach(async ({ request }) => {
    if (task) {
      const response = await request.delete(`/api/tasks/${task.id}`, { headers });
      expect(response.status(), await response.text()).toBe(204);
      task = null;
    }
  });

  test("moves tasks by drag and status menu while respecting workflow errors", async ({ page, request }) => {
    await page.goto("/#board");
    const view = board(page);
    await expect(shell(page).selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
    await view.inpSearch.fill(task.title);
    const card = view.cardTask(task.title);
    await expect(view.secColumn("Open").locator(".board-card")).toHaveCount(1);
    await expect(card).toHaveAttribute("draggable", "true");

    await test.step("Drag the task to In Progress", async () => {
      await card.dragTo(view.secColumn("In Progress"));
      await expect(view.secColumn("In Progress").getByRole("button", { name: task.title })).toBeVisible();
      await expect(view.msgStatus).toContainText("moved to In Progress");
      const response = await request.get(`/api/tasks/${task.id}`, { headers });
      expect((await response.json()).status).toBe("In Progress");
    });

    await test.step("Use the menu to move to Completed", async () => {
      await view.selStatus(task.title).selectOption("Completed");
      await expect(view.secColumn("Completed").getByRole("button", { name: task.title })).toBeVisible();
      await expect(view.selStatus(task.title).locator("option[value='Draft']")).toHaveCount(0);
    });

    await test.step("Surface a blocked closure without moving the card", async () => {
      await view.selStatus(task.title).selectOption("Closed");
      await expect(view.msgError).toContainText("Request closure approval before closing this task.");
      await expect(view.secColumn("Completed").getByRole("button", { name: task.title })).toBeVisible();
      await expect(view.selStatus(task.title)).toHaveValue("Completed");
      const response = await request.get(`/api/tasks/${task.id}`, { headers });
      expect((await response.json()).status).toBe("Completed");
    });
  });

  test("readers can view cards but cannot move them", async ({ page, request }) => {
    const email = `board-reader-${Date.now()}@daymark.example`;
    const registered = await request.post("/api/auth/register", {
      data: { email, password: "a-strong-password", display_name: "Board Reader" },
    });
    expect(registered.status(), await registered.text()).toBe(201);
    const session = await registered.json();
    const added = await request.post(`/api/teams/${teamId}/members`, {
      headers,
      data: { email, role: "Reader" },
    });
    expect(added.status(), await added.text()).toBe(201);

    await page.addInitScript(({ token, user, selectedTeam }) => {
      localStorage.setItem("daymark-token", token);
      localStorage.setItem("daymark-user", JSON.stringify(user));
      localStorage.setItem("daymark-team-id", String(selectedTeam));
    }, { token: session.access_token, user: session.user, selectedTeam: teamId });
    await page.goto("/#board");
    const view = board(page);
    await view.inpSearch.fill(task.title);
    await expect(view.cardTask(task.title)).toBeVisible();
    await expect(view.cardTask(task.title)).toHaveAttribute("draggable", "false");
    await expect(view.selStatus(task.title)).toBeDisabled();
  });

  test("loads additional cards in a populated column", async ({ page, request }) => {
    const response = await request.get(`/api/tasks?team_id=${teamId}&status=Open&exact_status=true&limit=1`, { headers });
    expect(response.ok()).toBeTruthy();
    const total = Number(response.headers()["x-total-count"]);
    expect(total).toBeGreaterThan(20);
    await page.goto("/#board");
    const column = board(page).secColumn("Open");
    await expect(column.locator(".board-card")).toHaveCount(20);
    await column.getByRole("button", { name: /Show more/ }).click();
    await expect(column.locator(".board-card")).toHaveCount(Math.min(40, total));
  });
});
