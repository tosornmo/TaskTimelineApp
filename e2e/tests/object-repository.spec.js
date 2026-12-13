import { expect, test } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { isoDate, recordTransition, storedSession, WORKSPACE } from "../support/daymark.js";
import {
  auditDialog, capacityPage, configDialog, departmentDialog, notifications, overview,
  projectsDialog, projectsPage, reports, shell, taskDialog, tasks, timeline, workspaceDialog,
} from "../support/objects.js";

test("reusable objects locate the main workspace controls", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Object repository");
  await allure.layer("e2e");
  await page.goto("/");
  const app = shell(page);
  await expect(app.selWorkspace.locator("option:checked"), "The app should show the selected workspace").toHaveText(WORKSPACE);
  await expect(overview(page).secSummary, "The overview summary should be visible").toBeVisible();

  const workspace = workspaceDialog(page, WORKSPACE);
  await recordTransition("Read-only workspace controls", {
    read: () => app.selWorkspace.locator("option:checked").innerText(),
    before: WORKSPACE,
    action: async () => {
      await app.btnWorkspace.click();
      await expect(workspace.inpMember, "Workspace management should expose the member field").toBeVisible();
      await expect(workspace.selRole, "Workspace management should expose the role selector").toBeVisible();
      await workspace.btnClose.click();
    },
    after: WORKSPACE,
  });

  await app.btnProjects.click();
  await expect(page.getByLabel("Search projects")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  const projects = projectsDialog(page);
  await expect(projects.field("Project name"), "Project management should expose the project name field").toBeVisible();
  await projects.btnClose.click();

  await app.lnkCapacity.click();
  const capacity = capacityPage(page);
  const row = capacity.rowMember("Ava Lindqvist");
  await expect(capacity.inpHours(row), "Ava's capacity field should be visible").toBeVisible();
  await expect(page).toHaveURL(/#capacity$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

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
    await recordTransition("Search for a missing task", {
      read: () => list.rowTask(title).count(),
      before: 0,
      action: async () => {
        await list.inpSearch.fill(title);
        await expect(page.getByText("Nothing matches just yet."), "An empty search should show the no-results message").toBeVisible();
      },
      after: 0,
    });
  });
});

test("create and edit projects and departments", async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Projects and departments");
  await allure.layer("e2e");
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
  await recordTransition("Create department", {
    read: () => row(department).count(),
    before: 0,
    action: () => departmentDialog.getByRole("button", { name: "Create department" }).click(),
    after: 1,
  });
  await expect(row(department)).toBeVisible();
  await row(department).click();
  const editDepartment = page.getByRole("dialog", { name: "Edit department" });
  await editDepartment.getByLabel("Department name").fill(renamedDepartment);
  await recordTransition("Rename department", {
    read: async () => ({ original: await row(department).count(), renamed: await row(renamedDepartment).count() }),
    before: { original: 1, renamed: 0 },
    action: () => editDepartment.getByRole("button", { name: "Save department" }).click(),
    after: { original: 0, renamed: 1 },
  });
  await expect(row(renamedDepartment)).toBeVisible();

  await page.getByRole("tab", { name: /^Projects/ }).click();
  await page.getByRole("button", { name: "New project" }).click();
  const manager = projectsDialog(page);
  await manager.field("Project name").fill(project);
  await manager.field("Department").selectOption({ label: renamedDepartment });
  await manager.field("Program").fill("Launch program");
  await recordTransition("Create project", {
    read: () => row(project).count(),
    before: 0,
    action: () => manager.btnCreate.click(),
    after: 1,
  });
  await expect(row(project)).toContainText(renamedDepartment);
  await page.getByLabel("Search projects").fill("Launch program");
  await expect(row(project)).toBeVisible();
  await expect(row("Customer Portal Refresh")).toHaveCount(0);
  await row(project).click();
  await expect(manager.field("Project name")).toHaveValue(project);
  await manager.field("Project name").fill(renamedProject);
  await manager.field("Mitigation plan").fill("Review before launch.");
  await recordTransition("Rename project", {
    read: async () => ({ original: await row(project).count(), renamed: await row(renamedProject).count() }),
    before: { original: 1, renamed: 0 },
    action: () => manager.btnSave.click(),
    after: { original: 0, renamed: 1 },
  });
  await expect(row(renamedProject)).toBeVisible();

  await page.reload();
  await expect(row(renamedProject)).toBeVisible();
  await row(renamedProject).click();
  await expect(manager.field("Department").locator("option:checked")).toHaveText(renamedDepartment);
  await expect(manager.field("Program")).toHaveValue("Launch program");
  await expect(manager.field("Mitigation plan")).toHaveValue("Review before launch.");
  await manager.btnClose.click();
  await shell(page).lnkCapacity.click();
  const capacity = capacityPage(page);
  const ava = capacity.rowMember("Ava Lindqvist");
  await recordTransition("Workspace member capacity", {
    read: () => capacity.inpHours(ava).inputValue(),
    action: async () => {
      await capacity.inpHours(ava).fill("5");
      await ava.getByRole("button", { name: "Save" }).click();
      await expect(ava).toContainText("0 / 5 h/week allocated to projects");
    },
    after: "5",
  });
  await expect(ava).toContainText("0 / 5 h/week allocated to projects");
  await shell(page).btnProjects.click();

  await row(renamedProject).click();
  const resources = manager.dlg.getByRole("region", { name: "Project resources" });
  await resources.getByLabel("Workspace member").selectOption({ label: "Ava Lindqvist" });
  await resources.getByLabel("Project hours/week", { exact: true }).fill("6");
  await expect(resources).toContainText("6 / 5 h/week allocated in workspace · Over capacity");
  const projectHours = resources.getByLabel("Ava Lindqvist project hours per week");
  const readProjectHours = async () => await projectHours.count() ? projectHours.inputValue() : null;
  await recordTransition("Add project allocation", {
    read: readProjectHours,
    before: null,
    action: () => resources.getByRole("button", { name: "Add resource" }).click(),
    after: "6",
  });
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("6");
  await expect(resources).toContainText("Project allocation: 6 h/week");
  await manager.btnClose.click();
  await page.reload();
  await expect(row(renamedProject)).toBeVisible();
  await row(renamedProject).click();
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("6");
  await expect(resources).toContainText("6 / 5 h/week allocated in workspace · Over capacity");
  await recordTransition("Update project allocation", {
    read: readProjectHours,
    before: "6",
    action: async () => {
      await projectHours.fill("3");
      await resources.locator(".resource-row").getByRole("button", { name: "Save" }).click();
      await expect(resources).toContainText("3 / 5 h/week allocated in workspace");
    },
    after: "3",
  });
  await expect(resources).toContainText("3 / 5 h/week allocated in workspace");
  await manager.btnClose.click();
  await row("Customer Portal Refresh").click();
  await resources.getByLabel("Workspace member").selectOption({ label: "Ava Lindqvist" });
  await resources.getByLabel("Project hours/week", { exact: true }).fill("4");
  await expect(resources).toContainText("7 / 5 h/week allocated in workspace · Over capacity");
  await recordTransition("Add allocation to another project", {
    read: readProjectHours,
    before: null,
    action: () => resources.getByRole("button", { name: "Add resource" }).click(),
    after: "4",
  });
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveValue("4");
  await manager.btnClose.click();
  await shell(page).lnkCapacity.click();
  await expect(ava).toContainText("7 / 5 h/week allocated to projects · Over capacity");
  await shell(page).btnProjects.click();
  await row("Customer Portal Refresh").click();
  page.once("dialog", (dialog) => dialog.accept());
  await recordTransition("Remove project allocation", {
    read: readProjectHours,
    before: "4",
    action: () => resources.getByRole("button", { name: "Remove Ava Lindqvist from project" }).click(),
    after: null,
  });
  await expect(resources.getByLabel("Ava Lindqvist project hours per week")).toHaveCount(0);
  await manager.btnClose.click();
  await shell(page).lnkCapacity.click();
  await expect(ava).toContainText("3 / 5 h/week allocated to projects");
  await shell(page).btnProjects.click();
  await row(renamedProject).click();
  await manager.field("Project name").fill("Unsaved");
  page.once("dialog", (dialog) => dialog.dismiss());
  await recordTransition("Cancel discarding project changes", {
    read: () => manager.field("Project name").inputValue(),
    before: "Unsaved",
    action: () => manager.btnClose.click(),
    after: "Unsaved",
  });
});

test("UC-20–22: distinguish empty results and show duplicate department errors", async ({ page, request }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Projects and departments");
  await allure.layer("e2e");
  const email = `structure-empty-${Date.now()}@daymark.example`;
  const registration = await request.post("/api/auth/register", {
    data: { email, password: "a-strong-password", display_name: "Structure Admin" },
  });
  expect(registration.status()).toBe(201);
  const session = await registration.json();
  await page.addInitScript(({ token, user }) => {
    localStorage.setItem("daymark-token", token);
    localStorage.setItem("daymark-user", JSON.stringify(user));
    localStorage.removeItem("daymark-team-id");
  }, { token: session.access_token, user: session.user });
  await page.goto("/#projects");
  const structure = projectsPage(page);
  await expect(structure.txtEmpty).toContainText("No projects yet.");
  await structure.tabDepartments.click();
  await expect(structure.txtEmpty).toContainText("No departments yet.");
  await structure.btnNewDepartment.click();
  const create = departmentDialog(page, "new");
  await create.inpName.fill("Operations");
  await recordTransition("Create first department", {
    read: () => structure.row("Operations").count(),
    before: 0,
    action: () => create.btnCreate.click(),
    after: 1,
  });
  await expect(structure.row("Operations")).toBeVisible();
  await structure.inpSearchDepartments.fill("missing");
  await expect(structure.txtEmpty).toContainText("Nothing matches just yet.");
  await structure.inpSearchDepartments.clear();
  await structure.btnNewDepartment.click();
  await create.inpName.fill("Operations");
  await recordTransition("Reject duplicate department", {
    read: () => structure.row("Operations").count(),
    before: 1,
    action: async () => {
      await create.btnCreate.click();
      await expect(create.msgError).toContainText("That department already exists.");
    },
    after: 1,
  });
  await expect(create.inpName).toHaveValue("Operations");
});

test("UC-20: readers cannot open the project management page", async ({ page, request }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Projects and departments");
  await allure.layer("e2e");
  const { token, teamId } = storedSession();
  const email = `structure-reader-${Date.now()}@daymark.example`;
  const registration = await request.post("/api/auth/register", {
    data: { email, password: "a-strong-password", display_name: "Structure Reader" },
  });
  expect(registration.status()).toBe(201);
  const session = await registration.json();
  const added = await request.post(`/api/teams/${teamId}/members`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { email, role: "Reader" },
  });
  expect(added.status()).toBe(201);
  await page.addInitScript(({ token: readerToken, user, selectedTeam }) => {
    localStorage.setItem("daymark-token", readerToken);
    localStorage.setItem("daymark-user", JSON.stringify(user));
    localStorage.setItem("daymark-team-id", String(selectedTeam));
  }, { token: session.access_token, user: session.user, selectedTeam: teamId });
  await page.goto("/#projects");
  await expect(shell(page).selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
  await expect(page.getByText("Only workspace administrators and managers can manage projects and departments.")).toBeVisible();
  await recordTransition("Reader project access", {
    read: async () => ({ navigation: await shell(page).btnProjects.count(), create: await projectsPage(page).btnNewProject.count() }),
    before: { navigation: 0, create: 0 },
    action: async () => {
      await page.reload();
      await expect(page.getByText("Only workspace administrators and managers can manage projects and departments.")).toBeVisible();
    },
    after: { navigation: 0, create: 0 },
  });
});

test("UC-09: save, restore and delete a filtered task view", async ({ page, request }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Task search");
  await allure.layer("e2e");
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  const suffix = Date.now();
  const query = `E2E saved view ${suffix}`;
  const viewName = `View ${suffix}`;
  const taskIds = [];
  try {
    for (const priority of ["High", "Low"]) {
      const response = await request.post(`/api/tasks?team_id=${teamId}`, {
        headers,
        data: { title: `${query} ${priority}`, priority, start_date: isoDate(0), due_date: isoDate(10) },
      });
      expect(response.status()).toBe(201);
      taskIds.push((await response.json()).id);
    }
    await page.goto("/#tasks");
    const list = tasks(page);
    await list.btnEveryone.click();
    await list.tabScope("All").click();
    await list.inpSearch.fill(query);
    await list.btnFilters.click();
    await list.filter("Priority").selectOption("High");
    await list.btnFilterDone.click();
    await expect(list.rowTask(`${query} High`)).toBeVisible();
    await expect(list.rowTask(`${query} Low`)).toHaveCount(0);
    await list.btnSaveView.click();
    await list.inpViewName.fill(viewName);
    await recordTransition("Save task view", {
      read: () => list.selSavedView.getByRole("option", { name: viewName }).count(),
      before: 0,
      action: () => list.btnSave.click(),
      after: 1,
    });
    await expect(list.selSavedView.locator("option:checked")).toHaveText(viewName);
    await page.reload();
    await list.selSavedView.selectOption({ label: viewName });
    await expect(list.inpSearch).toHaveValue(query);
    await expect(list.rowTask(`${query} High`)).toBeVisible();
    await expect(list.rowTask(`${query} Low`)).toHaveCount(0);
    await recordTransition("Delete task view", {
      read: () => list.selSavedView.getByRole("option", { name: viewName }).count(),
      before: 1,
      action: () => list.btnDeleteView.click(),
      after: 0,
    });
    await expect(list.selSavedView.getByRole("option", { name: viewName })).toHaveCount(0);
  } finally {
    for (const id of taskIds) {
      const response = await request.delete(`/api/tasks/${id}`, { headers });
      expect(response.status()).toBe(204);
    }
  }
});

test("UC-21–22: confirm project and department deletion without losing linked tasks", async ({ page, request }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Projects and departments");
  await allure.layer("e2e");
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  const departmentName = `E2E delete department ${Date.now()}`;
  const projectName = `${departmentName} project`;
  let departmentId;
  let projectId;
  let taskId;
  try {
    const department = await request.post(`/api/teams/${teamId}/departments`, { headers, data: { name: departmentName } });
    expect(department.status()).toBe(201);
    departmentId = (await department.json()).id;
    const project = await request.post(`/api/teams/${teamId}/projects`, { headers, data: { name: projectName, department_id: departmentId } });
    expect(project.status()).toBe(201);
    projectId = (await project.json()).id;
    const task = await request.post(`/api/tasks?team_id=${teamId}`, {
      headers, data: { title: `${projectName} task`, start_date: isoDate(0), due_date: isoDate(10), project_id: projectId },
    });
    expect(task.status()).toBe(201);
    taskId = (await task.json()).id;
    await page.goto("/#projects");
    const structure = projectsPage(page);
    await structure.row(projectName).click();
    const edit = projectsDialog(page);
    const projectState = async () => {
      const response = await request.get(`/api/tasks/${taskId}`, { headers });
      expect(response.status()).toBe(200);
      const linkedTask = await response.json();
      return { projectRows: await structure.row(projectName).count(), taskProjectId: linkedTask.project_id, taskProject: linkedTask.project };
    };
    page.once("dialog", (dialog) => dialog.dismiss());
    await recordTransition("Cancel project deletion", {
      read: projectState,
      before: { projectRows: 1, taskProjectId: projectId, taskProject: projectName },
      action: async () => {
        await edit.btnDelete.click();
        await expect(edit.dlg).toBeVisible();
      },
      after: { projectRows: 1, taskProjectId: projectId, taskProject: projectName },
    });
    page.once("dialog", (dialog) => dialog.accept());
    await recordTransition("Delete project", {
      read: projectState,
      before: { projectRows: 1, taskProjectId: projectId, taskProject: projectName },
      action: () => edit.btnDelete.click(),
      after: { projectRows: 0, taskProjectId: null, taskProject: projectName },
    });
    await expect(structure.row(projectName)).toHaveCount(0);
    projectId = null;
    await structure.tabDepartments.click();
    await structure.row(departmentName).click();
    const departmentEdit = departmentDialog(page, "edit");
    page.once("dialog", (dialog) => dialog.accept());
    await recordTransition("Delete department", {
      read: () => structure.row(departmentName).count(),
      before: 1,
      action: () => departmentEdit.btnDelete.click(),
      after: 0,
    });
    await expect(structure.row(departmentName)).toHaveCount(0);
    departmentId = null;
    const remaining = await request.get(`/api/tasks/${taskId}`, { headers });
    expect(remaining.status()).toBe(200);
    expect(await remaining.json()).toMatchObject({ project_id: null, project: projectName, department_id: null });
  } finally {
    if (taskId) expect((await request.delete(`/api/tasks/${taskId}`, { headers })).status()).toBe(204);
    if (projectId) expect((await request.delete(`/api/projects/${projectId}`, { headers })).status()).toBe(204);
    if (departmentId) expect((await request.delete(`/api/departments/${departmentId}`, { headers })).status()).toBe(204);
  }
});
