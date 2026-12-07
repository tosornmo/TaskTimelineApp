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
  await expect(app.selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
  await expect(overview(page).secSummary).toBeVisible();

  await app.btnWorkspace.click();
  const workspace = workspaceDialog(page, WORKSPACE);
  await expect(workspace.inpMember).toBeVisible();
  await expect(workspace.selRole).toBeVisible();
  await workspace.btnClose.click();

  await app.btnProjects.click();
  const projects = projectsDialog(page);
  await expect(projects.inpDepartment).toBeVisible();
  await expect(projects.selProject).toBeVisible();
  await expect(projects.field("Project name")).toBeVisible();
  await projects.btnClose.click();

  await app.btnCapacity.click();
  const capacity = capacityDialog(page);
  const row = capacity.rowMember("Ava Lindqvist");
  await expect(capacity.inpHours(row)).toBeVisible();
  await capacity.btnClose.click();

  await app.btnConfig.click();
  const config = configDialog(page);
  await expect(config.field("Statuses")).toBeVisible();
  await expect(config.chk("Require 100% task progress before completion")).toBeVisible();
  await config.btnClose.click();

  await app.btnAudit.click();
  const audit = auditDialog(page);
  await expect(audit.dlg).toBeVisible();
  await audit.btnClose.click();

  await app.btnNotifications.click();
  await expect(notifications(page).sec).toBeVisible();
  await app.btnNotifications.click();

  await app.lnkTasks.click();
  const list = tasks(page);
  await expect(list.inpSearch).toBeVisible();
  await list.btnFilters.click();
  await expect(list.filter("Priority")).toBeVisible();
  await list.btnFilterDone.click();
  await expect(list.tabScope("All")).toBeVisible();
  await app.btnNewTask.click();
  const task = taskDialog(page, "new");
  await expect(task.inpTitle).toBeVisible();
  await expect(task.selProject).toBeVisible();
  await task.btnCancel.click();

  await app.lnkTimeline.click();
  const chart = timeline(page);
  await expect(chart.btnRange("4 weeks")).toBeVisible();
  await expect(chart.chkCompleted).toBeVisible();

  await app.lnkReports.click();
  const report = reports(page);
  await expect(report.btnReport("Task status")).toBeVisible();
  await expect(report.btnExcel).toBeEnabled();
  await report.btnReport("Task status").click();
  await expect(report.btnCsv).toBeEnabled();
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
    await expect(app.selWorkspace.locator("option:checked")).toHaveText("Northwind Operations");
    await list.btnEveryone.click();
    await list.tabScope("All").click();
  });
  await test.step("Search and verify the result", async () => {
    await list.inpSearch.fill(title);
    await expect(list.rowTask(title)).toHaveCount(0);
    await expect(page.getByText("Nothing matches just yet.")).toBeVisible();
  });
});
