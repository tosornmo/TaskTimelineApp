import { expect, test } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { isoDate, storedSession, waitForValue, WORKSPACE } from "../support/daymark.js";
import { board, overview, projectsDialog, projectsPage, reports, shell, taskDialog, taskRow, tasks } from "../support/objects.js";

const projectName = `E2E counts ${Date.now()}-${process.pid}`;
const titles = [`${projectName} first`, `${projectName} second`];

async function cleanup(request) {
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  const taskResponse = await request.get("/api/tasks", { headers, params: { team_id: teamId, q: projectName } });
  expect(taskResponse.status(), "Cleanup should find test tasks").toBe(200);
  const foundTasks = (await taskResponse.json()).filter((task) => titles.includes(task.title));
  for (const task of foundTasks) {
    expect((await request.delete(`/api/tasks/${task.id}`, { headers })).status(), `Cleanup should delete ${task.title}`).toBe(204);
  }
  const projectsResponse = await request.get(`/api/teams/${teamId}/projects`, { headers });
  expect(projectsResponse.status(), "Cleanup should find the test project").toBe(200);
  const foundProjects = (await projectsResponse.json()).filter((project) => project.name === projectName);
  for (const project of foundProjects) {
    expect((await request.delete(`/api/projects/${project.id}`, { headers })).status(), "Cleanup should delete the test project").toBe(204);
  }
  const remainingTasks = await request.get("/api/tasks", { headers, params: { team_id: teamId, q: projectName } });
  expect(remainingTasks.status()).toBe(200);
  expect((await remainingTasks.json()).filter((task) => titles.includes(task.title)), "Test tasks should be gone").toHaveLength(0);
  const remainingProjects = await request.get(`/api/teams/${teamId}/projects`, { headers });
  expect(remainingProjects.status()).toBe(200);
  expect((await remainingProjects.json()).filter((project) => project.name === projectName), "Test project should be gone").toHaveLength(0);
}

test.afterEach(async ({ request }) => {
  test.setTimeout(60_000);
  await cleanup(request);
});

test("task counts stay consistent across the workspace through creation and completion", async ({ page, request }, testInfo) => {
  test.setTimeout(180_000);
  await allure.epic("UI end-to-end");
  await allure.feature("Cross-page task counts");
  await allure.layer("e2e");

  const app = shell(page);

  async function screenshot(name, area, highlights) {
    for (const locator of highlights) {
      await locator.evaluate((element) => {
        element.setAttribute("data-e2e-original-style", element.getAttribute("style") || "");
        element.style.outline = "3px solid #ff1744";
        element.style.outlineOffset = "-3px";
      });
    }
    try {
      await testInfo.attach(name, { body: await area.screenshot(), contentType: "image/png" });
    } finally {
      for (const locator of highlights) {
        await locator.evaluate((element) => {
          element.setAttribute("style", element.getAttribute("data-e2e-original-style"));
          element.removeAttribute("data-e2e-original-style");
        });
      }
    }
  }

  async function readCount(locator) {
    const texts = await locator.allTextContents();
    const text = texts.length === 1 ? texts[0].trim() : "";
    const count = /^\d+$/.test(text) ? Number(text) : null;
    return Number.isSafeInteger(count) ? count : null;
  }

  async function number(locator, description) {
    const { value } = await waitForValue(() => readCount(locator), (count) => count !== null);
    expect(value, `${description} should be a loaded number`).not.toBeNull();
    return value;
  }

  let previousSnapshot;
  let previousExpected = { open: 0, done: 0 };

  async function review(label, expected, baseline) {
    const snapshot = {};
    const comparisons = [];

    async function checkCount(key, locator, offset, previousOffset, isolated = false) {
      if (!baseline) {
        if (isolated) await expect.soft(locator, `${key} should start empty`).toHaveText("0");
        const actual = await number(locator, key);
        snapshot[key] = actual;
        const result = isolated ? (actual === 0 ? "PASS" : "FAIL") : "BASELINE";
        const line = `${key}: baseline=${actual} (number)${isolated ? `, expected=0, actual=${actual}` : ""}, ${result}`;
        comparisons.push(line);
        console.log(`[${label}] ${line}`);
        if (isolated) expect.soft(actual, `${key} baseline should be empty`).toBe(0);
        return;
      }

      const target = baseline[key] + offset;
      const expectedChange = offset - previousOffset;
      const { value: actual } = await waitForValue(() => readCount(locator), (count) => count === target);
      const actualChange = actual === null || previousSnapshot[key] === null ? null : actual - previousSnapshot[key];
      snapshot[key] = actual;
      const result = actual === target && actualChange === expectedChange ? "PASS" : "FAIL";
      const line = `${key}: baseline=${baseline[key]}, previous=${previousSnapshot[key]}, change expected=${expectedChange} actual=${actualChange}, count expected=${target} (number) actual=${actual} (${actual === null ? "invalid" : "number"}), ${result}`;
      comparisons.push(line);
      console.log(`[${label}] ${line}`);
      expect.soft(actual, `${label}: ${key} should equal baseline ${baseline[key]} plus ${offset}`).toBe(target);
      expect.soft(actualChange, `${label}: ${key} change from the previous review`).toBe(expectedChange);
    }

    async function inspectPages() {
      await app.lnkOverview.click();
      const summary = overview(page);
      const open = summary.card("Open tasks");
      const done = summary.card("Done");
      await checkCount("Overview / Open work", open.locator("strong"), expected.open, previousExpected.open);
      await checkCount("Overview / Done", done.locator("strong"), expected.done, previousExpected.done);
      await screenshot(`${label} - overview`, summary.secSummary, [open, done]);

      await app.lnkTasks.click();
      const list = tasks(page);
      await list.btnEveryone.click();
      await list.tabScope("All").click();
      const summaryResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/tasks/summary" && url.searchParams.get("q") === projectName && response.ok();
      });
      await list.inpSearch.fill(projectName);
      await summaryResponse;
      for (const [scope, count, previousCount] of [
        ["All", expected.open + expected.done, previousExpected.open + previousExpected.done],
        ["Open", expected.open, previousExpected.open],
        ["Done", expected.done, previousExpected.done],
      ]) {
        await checkCount(`Tasks / ${scope}`, list.txtScopeCount(scope), count, previousCount, true);
      }
      for (let index = 0; index < titles.length; index += 1) {
        const row = list.rowTask(titles[index]);
        await expect(row, `Task ${index + 1} should appear only after creation`).toHaveCount(index < expected.open + expected.done ? 1 : 0);
        if (index < expected.open + expected.done) {
          await expect(taskRow(row, titles[index]).txtStatus).toHaveText(index === 1 && expected.done ? "Completed" : "Open");
        }
      }
      const taskHighlights = [list.tabScope("All"), list.tabScope("Open"), list.tabScope("Done")];
      for (let index = 0; index < expected.open + expected.done; index += 1) {
        taskHighlights.push(list.rowTask(titles[index]));
      }
      if (!expected.open && !expected.done) taskHighlights.push(list.txtEmpty);
      await screenshot(`${label} - tasks`, list.sec, taskHighlights);

      await app.lnkBoard.click();
      const view = board(page);
      const lane = view.secProject(projectName);
      await lane.getByRole("button", { name: projectName, exact: true }).click();
      for (const [status, count, previousCount] of [
        ["Open", expected.open, previousExpected.open],
        ["Completed", expected.done, previousExpected.done],
      ]) {
        await checkCount(`Board / ${status}`, view.txtColumnCount(status, projectName), count, previousCount, true);
      }
      for (let index = 0; index < expected.open + expected.done; index += 1) {
        const status = index === 1 && expected.done ? "Completed" : "Open";
        await expect(view.secColumn(status, projectName).getByRole("button", { name: titles[index], exact: true })).toBeVisible();
      }
      for (const status of ["Open", "Completed"]) {
        const highlights = [view.txtColumnCount(status, projectName)];
        for (let index = 0; index < expected.open + expected.done; index += 1) {
          if ((index === 1 && expected.done ? "Completed" : "Open") === status) highlights.push(view.cardTask(titles[index]));
        }
        await screenshot(`${label} - board ${status}`, view.secColumn(status, projectName), highlights);
      }

      await app.lnkReports.click();
      const report = reports(page);
      const metric = (name) => report.metric(name).locator("strong");
      for (const [name, locator, count, previousCount] of [
        ["Total tasks", metric("Total tasks"), expected.open + expected.done, previousExpected.open + previousExpected.done],
        ["Open work", metric("Open"), expected.open, previousExpected.open],
        ["Completed work", metric("Completed"), expected.done, previousExpected.done],
        ["Open status", report.statusCount("Open"), expected.open, previousExpected.open],
        ["Completed status", report.statusCount("Completed"), expected.done, previousExpected.done],
      ]) {
        await checkCount(`Reports / ${name}`, locator, count, previousCount);
      }
      await screenshot(`${label} - reports`, report.sec, [
        report.metric("Total tasks"), report.metric("Open"), report.metric("Completed"),
        report.statusCount("Open"), report.statusCount("Completed"),
      ]);
      await report.btnReport("Task status").click();
      for (let index = 0; index < titles.length; index += 1) {
        const row = report.rowTask(titles[index]);
        await expect(row, `Task ${index + 1} should be represented in the status report after creation`).toHaveCount(index < expected.open + expected.done ? 1 : 0);
        if (index < expected.open + expected.done) {
          const title = row.getByRole("cell", { name: titles[index], exact: true });
          const status = row.getByRole("cell", { name: index === 1 && expected.done ? "Completed" : "Open", exact: true });
          await expect(status).toBeVisible();
          await screenshot(`${label} - status report task ${index + 1}`, row, [title, status]);
        }
      }
    }

    try {
      await test.step(`Review all pages: ${label}`, inspectPages);
    } finally {
      await testInfo.attach(`${label} - count comparisons`, {
        body: comparisons.join("\n"),
        contentType: "text/plain",
      });
    }
    previousSnapshot = snapshot;
    previousExpected = expected;
    return baseline || snapshot;
  }

  await test.step("Create a project in the signed-in workspace", async () => {
    await page.goto("/#projects");
    await expect(app.selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
    await projectsPage(page).btnNewProject.click();
    const form = projectsDialog(page);
    await form.field("Project name").fill(projectName);
    await form.btnCreate.click();
    await expect(projectsPage(page).row(projectName)).toBeVisible();
    await projectsPage(page).inpSearchProjects.fill(projectName);
    await screenshot("Signed-in workspace and created project", page, [app.selWorkspace, projectsPage(page).row(projectName)]);
  });

  const baseline = await review("Before creation", { open: 0, done: 0 });
  for (let index = 0; index < titles.length; index += 1) {
    await test.step(`Create task ${index + 1}`, async () => {
      await app.lnkTasks.click();
      await app.btnNewTask.click();
      const form = taskDialog(page, "new");
      await form.inpTitle.fill(titles[index]);
      await form.inpStart.fill(isoDate(0));
      await form.inpDue.fill(isoDate(10));
      await form.selProject.selectOption({ label: projectName });
      await screenshot(`Task ${index + 1} - creation form`, form.dlg, [form.inpTitle, form.selProject, form.inpStart, form.inpDue]);
      await form.btnSave.click();
      await expect(form.dlg).toBeHidden();
    });
    await review(`After task ${index + 1}`, { open: index + 1, done: 0 }, baseline);
  }

  await test.step("Move the second task to Completed on the board", async () => {
    await app.lnkBoard.click();
    const view = board(page);
    await view.secProject(projectName).getByRole("button", { name: projectName, exact: true }).click();
    await view.selStatus(titles[1]).selectOption("Completed");
    await expect(view.msgStatus).toContainText(`${titles[1]} moved to Completed`);
    await expect(view.secColumn("Completed", projectName).getByRole("button", { name: titles[1], exact: true })).toBeVisible();
    await screenshot("Move confirmed", view.secColumn("Completed", projectName), [view.txtColumnCount("Completed", projectName), view.cardTask(titles[1])]);
  });
  await review("After completion", { open: 1, done: 1 }, baseline);

  await test.step("Verify cleanup in the task and project pages", async () => {
    await cleanup(request);
    await page.reload();
    await page.goto("/#tasks");
    const list = tasks(page);
    await list.btnEveryone.click();
    await list.tabScope("All").click();
    const summaryResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/tasks/summary" && url.searchParams.get("q") === projectName && response.ok();
    });
    await list.inpSearch.fill(projectName);
    await summaryResponse;
    await expect(list.txtScopeCount("All"), "No test tasks should remain in the task list").toHaveText("0");
    await expect(list.txtEmpty).toBeVisible();
    await screenshot("Cleanup - no tasks", list.sec, [list.inpSearch, list.tabScope("All"), list.txtEmpty]);

    await app.btnProjects.click();
    const projects = projectsPage(page);
    await expect(projects.row("Customer Portal Refresh"), "Workspace projects should finish loading").toBeVisible();
    await projects.inpSearchProjects.fill(projectName);
    await expect(projects.row(projectName), "The deleted test project should not appear").toHaveCount(0);
    await expect(projects.txtEmpty).toContainText("Nothing matches just yet.");
    await screenshot("Cleanup - no project", page, [projects.inpSearchProjects, projects.txtEmpty]);
  });
});
