import { expect, test } from "@playwright/test";
import * as allure from "allure-js-commons";
import { WORKSPACE } from "../support/daymark.js";
import {
  auditDialog, capacityDialog, configDialog, notifications, overview,
  projectsDialog, reports, shell, taskDialog, tasks, timeline, workspaceDialog,
} from "../support/objects.js";

test("reusable objects locate the main workspace controls", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Object repository");
  await allure.layer("e2e");
  await page.goto("/");
  const app = shell(page);
  await expect(app.selWorkspace.locator("option:checked"), "The app should show the selected workspace").toHaveText(WORKSPACE);
  await expect(overview(page).secSummary, "The overview summary should be visible").toBeVisible();

  await app.btnWorkspace.click();
  const workspace = workspaceDialog(page, WORKSPACE);
  await expect(workspace.inpMember, "Workspace management should expose the member field").toBeVisible();
  await expect(workspace.selRole, "Workspace management should expose the role selector").toBeVisible();
  await workspace.btnClose.click();

  await app.btnProjects.click();
  const projects = projectsDialog(page);
  await expect(projects.inpDepartment, "Project management should expose the department field").toBeVisible();
  await expect(projects.selProject, "Project management should expose the project selector").toBeVisible();
  await expect(projects.field("Project name"), "Project management should expose the project name field").toBeVisible();
  await projects.btnClose.click();

  await app.btnCapacity.click();
  const capacity = capacityDialog(page);
  const row = capacity.rowMember("Ava Lindqvist");
  await expect(capacity.inpHours(row), "Ava's capacity field should be visible").toBeVisible();
  await capacity.btnClose.click();

  await app.btnConfig.click();
  const config = configDialog(page);
  await expect(config.field("Statuses"), "Configuration should expose statuses").toBeVisible();
  await expect(config.chk("Require 100% task progress before completion"), "Configuration should expose the completion rule").toBeVisible();
  await config.btnClose.click();

  await app.btnAudit.click();
  const audit = auditDialog(page);
  await expect(audit.dlg, "The audit dialog should open").toBeVisible();
  await audit.btnClose.click();

  await app.btnNotifications.click();
  await expect(notifications(page).sec, "The notification panel should open").toBeVisible();
  await app.btnNotifications.click();

  await app.lnkTasks.click();
  const list = tasks(page);
  await expect(list.inpSearch, "The task search should be visible").toBeVisible();
  await list.btnFilters.click();
  await expect(list.filter("Priority"), "The priority filter should be visible").toBeVisible();
  await list.btnFilterDone.click();
  await expect(list.tabScope("All"), "The All tasks tab should be visible").toBeVisible();
  await app.btnNewTask.click();
  const task = taskDialog(page, "new");
  await expect(task.inpTitle, "The task form should expose the title").toBeVisible();
  await expect(task.selProject, "The task form should expose the project selector").toBeVisible();
  await task.btnCancel.click();

  await app.lnkTimeline.click();
  const chart = timeline(page);
  await expect(chart.btnRange("4 weeks"), "The timeline should offer the four-week range").toBeVisible();
  await expect(chart.chkCompleted, "The timeline should expose the completed-task filter").toBeVisible();

  await app.lnkReports.click();
  const report = reports(page);
  await expect(report.btnReport("Task status"), "Reports should offer the task status report").toBeVisible();
  await expect(report.btnExcel, "The report Excel export should be enabled").toBeEnabled();
  await report.btnReport("Task status").click();
  await expect(report.btnCsv, "The task status CSV export should be enabled").toBeEnabled();
});

test("search for a missing task", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Task search");
  await allure.layer("e2e");
  const app = shell(page);
  const list = tasks(page);
  const title = `Missing task ${Date.now()}`;

  await test.step("Open all workspace tasks", async () => {
    await page.goto("/#tasks");
    await expect(app.selWorkspace.locator("option:checked"), "Search should use the selected workspace").toHaveText(WORKSPACE);
    await list.btnEveryone.click();
    await list.tabScope("All").click();
  });
  await test.step("Search and verify the result", async () => {
    await list.inpSearch.fill(title);
    await expect(list.rowTask(title), "Searching for a nonexistent task should return no rows").toHaveCount(0);
    await expect(page.getByText("Nothing matches just yet."), "An empty search should show the no-results message").toBeVisible();
  });
});
