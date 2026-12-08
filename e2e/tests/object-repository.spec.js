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
  await expect(page.getByLabel("Search projects")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  const projects = projectsDialog(page);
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

test("create and edit projects and departments", async ({ page }) => {
  const suffix = Date.now();
  const department = `E2E department ${suffix}`;
  const renamedDepartment = `${department} renamed`;
  const project = `E2E project ${suffix}`;
  const renamedProject = `${project} renamed`;
  const row = (name) => page.locator(".structure-row").filter({ has: page.getByText(name, { exact: true }) });

  await page.goto("/#projects");
  await expect(shell(page).selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
  await expect(row("Customer Portal Refresh")).toBeVisible();
  await page.getByRole("tab", { name: /^Departments/ }).click();
  await expect(row("Customer Service")).toBeVisible();
  await page.getByRole("button", { name: "New department" }).click();
  const departmentDialog = page.getByRole("dialog", { name: "Create a department" });
  await departmentDialog.getByLabel("Department name").fill(department);
  await departmentDialog.getByRole("button", { name: "Create department" }).click();
  await expect(row(department)).toBeVisible();
  await row(department).click();
  const editDepartment = page.getByRole("dialog", { name: "Edit department" });
  await editDepartment.getByLabel("Department name").fill(renamedDepartment);
  await editDepartment.getByRole("button", { name: "Save department" }).click();
  await expect(row(renamedDepartment)).toBeVisible();

  await page.getByRole("tab", { name: /^Projects/ }).click();
  await page.getByRole("button", { name: "New project" }).click();
  const manager = projectsDialog(page);
  await manager.field("Project name").fill(project);
  await manager.field("Department").selectOption({ label: renamedDepartment });
  await manager.field("Program").fill("Launch program");
  await manager.btnCreate.click();
  await expect(row(project)).toContainText(renamedDepartment);
  await page.getByLabel("Search projects").fill("Launch program");
  await expect(row(project)).toBeVisible();
  await expect(row("Customer Portal Refresh")).toHaveCount(0);
  await row(project).click();
  await expect(manager.field("Project name")).toHaveValue(project);
  await manager.field("Project name").fill(renamedProject);
  await manager.field("Mitigation plan").fill("Review before launch.");
  await manager.btnSave.click();
  await expect(row(renamedProject)).toBeVisible();

  await page.reload();
  await expect(row(renamedProject)).toBeVisible();
  await row(renamedProject).click();
  await expect(manager.field("Department").locator("option:checked")).toHaveText(renamedDepartment);
  await expect(manager.field("Program")).toHaveValue("Launch program");
  await expect(manager.field("Mitigation plan")).toHaveValue("Review before launch.");
  await manager.btnClose.click();
  await shell(page).btnCapacity.click();
  const capacity = capacityDialog(page);
  const ava = capacity.rowMember("Ava Lindqvist");
  await capacity.inpHours(ava).fill("5");
  await ava.getByRole("button", { name: "Save" }).click();
  await expect(ava).toContainText("0 / 5 h/week allocated to projects");
  await capacity.btnClose.click();

  await row(renamedProject).click();
  const resources = manager.dlg.getByRole("region", { name: "Project resources" });
  await resources.getByLabel("Workspace member").selectOption({ label: "Ava Lindqvist" });
  await resources.getByLabel("Project hours/week", { exact: true }).fill("6");
  await expect(resources).toContainText("6 / 5 h/week allocated in workspace · Over capacity");
  await resources.getByRole("button", { name: "Add resource" }).click();
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("6");
  await expect(resources).toContainText("Project allocation: 6 h/week");
  await manager.btnClose.click();
  await page.reload();
  await expect(row(renamedProject)).toBeVisible();
  await row(renamedProject).click();
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("6");
  await expect(resources).toContainText("6 / 5 h/week allocated in workspace · Over capacity");
  await resources.getByLabel("Ava Lindqvist project hours per week").fill("3");
  await resources.locator(".resource-row").getByRole("button", { name: "Save" }).click();
  await expect(resources).toContainText("3 / 5 h/week allocated in workspace");
  await manager.btnClose.click();
  await row("Customer Portal Refresh").click();
  await resources.getByLabel("Workspace member").selectOption({ label: "Ava Lindqvist" });
  await resources.getByLabel("Project hours/week", { exact: true }).fill("4");
  await expect(resources).toContainText("7 / 5 h/week allocated in workspace · Over capacity");
  await resources.getByRole("button", { name: "Add resource" }).click();
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("4");
  await manager.btnClose.click();
  await shell(page).btnCapacity.click();
  await expect(ava).toContainText("7 / 5 h/week allocated to projects · Over capacity");
  await capacity.btnClose.click();
  await row("Customer Portal Refresh").click();
  page.once("dialog", (dialog) => dialog.accept());
  await resources.getByRole("button", { name: "Remove Ava Lindqvist from project" }).click();
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveCount(0);
  await manager.btnClose.click();
  await shell(page).btnCapacity.click();
  await expect(ava).toContainText("3 / 5 h/week allocated to projects");
  await capacity.btnClose.click();
  await row(renamedProject).click();
  await manager.field("Project name").fill("Unsaved");
  page.once("dialog", (dialog) => dialog.dismiss());
  await manager.btnClose.click();
  await expect(manager.field("Project name")).toHaveValue("Unsaved");
});
