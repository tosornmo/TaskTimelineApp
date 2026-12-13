import { expect, test } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { isoDate, recordTransition, storedSession, WORKSPACE } from "../support/daymark.js";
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
    expect(response.status(), "The board test task should be created (HTTP 201)").toBe(201);
    task = await response.json();
  });

  test.afterEach(async ({ request }) => {
    if (task) {
      const response = await request.delete(`/api/tasks/${task.id}`, { headers });
      expect(response.status(), "The board test task should be deleted during cleanup (HTTP 204)").toBe(204);
      task = null;
    }
  });

  test("moves tasks by drag and status menu while respecting workflow errors", async ({ page, request }) => {
    await page.goto("/#board");
    const view = board(page);
    await expect(shell(page).selWorkspace.locator("option:checked"), "The board should use the selected workspace").toHaveText(WORKSPACE);
    await view.inpSearch.fill(task.title);
    const card = view.cardTask(task.title);
    await expect(view.secColumn("Open").locator(".board-card"), "The filtered Open column should contain the test task").toHaveCount(1);
    await expect(card, "A manager should be able to drag the task").toHaveAttribute("draggable", "true");

    await test.step("Drag the task to In Progress", async () => {
      await recordTransition("Drag board task", {
        read: async () => (await (await request.get(`/api/tasks/${task.id}`, { headers })).json()).status,
        before: "Open",
        action: () => card.dragTo(view.secColumn("In Progress")),
        after: "In Progress",
      });
      await expect(view.secColumn("In Progress").getByRole("button", { name: task.title }), "The card should move to In Progress").toBeVisible();
      await expect(view.msgStatus, "The board should confirm the move").toContainText("moved to In Progress");
      const response = await request.get(`/api/tasks/${task.id}`, { headers });
      expect((await response.json()).status, "The API should persist the dragged status").toBe("In Progress");
    });

    await test.step("Use the menu to move to Completed", async () => {
      await recordTransition("Complete board task", {
        read: async () => (await (await request.get(`/api/tasks/${task.id}`, { headers })).json()).status,
        before: "In Progress",
        action: () => view.selStatus(task.title).selectOption("Completed"),
        after: "Completed",
      });
      await expect(view.secColumn("Completed").getByRole("button", { name: task.title }), "The menu should move the card to Completed").toBeVisible();
      await expect(view.selStatus(task.title).locator("option[value='Draft']"), "An unavailable transition should not appear in the menu").toHaveCount(0);
    });

    await test.step("Surface a blocked closure without moving the card", async () => {
      await recordTransition("Rejected board closure", {
        read: async () => (await (await request.get(`/api/tasks/${task.id}`, { headers })).json()).status,
        before: "Completed",
        action: async () => {
          await view.selStatus(task.title).selectOption("Closed");
          await expect(view.msgError).toContainText("Request closure approval before closing this task.");
        },
        after: "Completed",
      });
      await expect(view.msgError, "The board should explain why closure was rejected").toContainText("Request closure approval before closing this task.");
      await expect(view.secColumn("Completed").getByRole("button", { name: task.title }), "A rejected closure should leave the card in Completed").toBeVisible();
      await expect(view.selStatus(task.title), "The status selector should revert to Completed").toHaveValue("Completed");
      const response = await request.get(`/api/tasks/${task.id}`, { headers });
      expect((await response.json()).status, "A rejected closure should not change the stored status").toBe("Completed");
    });
  });

  test("readers can view cards but cannot move them", async ({ page, request }) => {
    const email = `board-reader-${Date.now()}@daymark.example`;
    const registered = await request.post("/api/auth/register", {
      data: { email, password: "a-strong-password", display_name: "Board Reader" },
    });
    expect(registered.status(), "The reader account should be registered (HTTP 201)").toBe(201);
    const session = await registered.json();
    const added = await request.post(`/api/teams/${teamId}/members`, {
      headers,
      data: { email, role: "Reader" },
    });
    expect(added.status(), "The reader should be added to the workspace (HTTP 201)").toBe(201);

    await page.addInitScript(({ token, user, selectedTeam }) => {
      localStorage.setItem("daymark-token", token);
      localStorage.setItem("daymark-user", JSON.stringify(user));
      localStorage.setItem("daymark-team-id", String(selectedTeam));
    }, { token: session.access_token, user: session.user, selectedTeam: teamId });
    await page.goto("/#board");
    const view = board(page);
    await view.inpSearch.fill(task.title);
    await recordTransition("Reader board permissions", {
      read: async () => (await (await request.get(`/api/tasks/${task.id}`, { headers })).json()).status,
      before: "Open",
      action: async () => {
        await expect(view.cardTask(task.title), "The reader should see the task card").toBeVisible();
        await expect(view.cardTask(task.title), "The reader should not be able to drag the card").toHaveAttribute("draggable", "false");
        await expect(view.selStatus(task.title), "The reader should not be able to change the status").toBeDisabled();
      },
      after: "Open",
    });
  });

  test("loads additional cards in a populated column", async ({ page, request }) => {
    const prefix = `Board pagination ${Date.now()}`;
    const createdIds = [];
    try {
      for (let index = 0; index < 21; index += 1) {
        const response = await request.post(`/api/tasks?team_id=${teamId}`, {
          headers,
          data: { title: `${prefix} ${index}`, start_date: isoDate(0), due_date: isoDate(10), status: "Open" },
        });
        expect(response.status(), "A pagination task should be created").toBe(201);
        createdIds.push((await response.json()).id);
      }
      await page.goto("/#board");
      const view = board(page);
      await view.inpSearch.fill(prefix);
      const column = view.secColumn("Open");
      await expect(column.locator(".board-card"), "The filtered Open column should initially display 20 cards").toHaveCount(20);
      await recordTransition("Board pagination", {
        read: () => column.locator(".board-card").count(),
        before: 20,
        action: () => column.getByRole("button", { name: "Show more · 1 remaining", exact: true }).click(),
        after: 21,
      });
      await expect(column.locator(".board-card"), "Show more should load the remaining card").toHaveCount(21);
    } finally {
      for (const id of createdIds) {
        const response = await request.delete(`/api/tasks/${id}`, { headers });
        expect(response.status(), "A pagination task should be deleted during cleanup").toBe(204);
      }
    }
  });

  test("groups tasks into project swimlanes and keeps status moves within their project", async ({ page, request }) => {
    const projectsResponse = await request.get(`/api/teams/${teamId}/projects`, { headers });
    expect(projectsResponse.status()).toBe(200);
    const [first, second] = await projectsResponse.json();
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect((await request.patch(`/api/tasks/${task.id}`, { headers, data: { project_id: first.id } })).status()).toBe(200);
    const otherResponse = await request.post(`/api/tasks?team_id=${teamId}`, {
      headers, data: { title: `${task.title} second project`, project_id: second.id, start_date: isoDate(0), due_date: isoDate(10) },
    });
    expect(otherResponse.status()).toBe(201);
    const other = await otherResponse.json();
    try {
      await page.goto("/#board");
      const view = board(page);
      await view.inpSearch.fill(task.title);
      await view.secProject(first.name).getByRole("button", { name: first.name, exact: true }).click();
      await view.secProject(second.name).getByRole("button", { name: second.name, exact: true }).click();
      await expect(view.secColumn("Open", first.name).locator(".board-card")).toHaveCount(1);
      await expect(view.secColumn("Open", second.name).locator(".board-card")).toHaveCount(1);
      await expect(view.secColumn("Open").locator(".board-card")).toHaveCount(0);
      await expect(view.secProject(first.name).getByRole("button", { name: other.title, exact: true })).toHaveCount(0);
      const card = view.cardTask(task.title);
      const readStatus = async () => {
        const persisted = await (await request.get(`/api/tasks/${task.id}`, { headers })).json();
        return { project: persisted.project_id, status: persisted.status };
      };
      await recordTransition("Rejected cross-project move", {
        read: readStatus,
        before: { project: first.id, status: "Open" },
        action: () => card.dragTo(view.secColumn("In Progress", second.name)),
        after: { project: first.id, status: "Open" },
      });
      await expect(view.secColumn("Open", first.name).getByRole("button", { name: task.title, exact: true })).toBeVisible();
      await recordTransition("Move within project", {
        read: readStatus,
        before: { project: first.id, status: "Open" },
        action: () => card.dragTo(view.secColumn("In Progress", first.name)),
        after: { project: first.id, status: "In Progress" },
      });
      await expect(view.secColumn("In Progress", first.name).getByRole("button", { name: task.title, exact: true })).toBeVisible();
      const persisted = await (await request.get(`/api/tasks/${task.id}`, { headers })).json();
      expect(persisted.project_id).toBe(first.id);
      expect(persisted.status).toBe("In Progress");
    } finally {
      expect((await request.delete(`/api/tasks/${other.id}`, { headers })).status()).toBe(204);
    }
  });
});
