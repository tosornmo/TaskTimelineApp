import { randomUUID } from "node:crypto";
import { expect, test as base } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { attachScreenshot, isoDate, recordTransition, storedSession, WORKSPACE } from "../support/daymark.js";
import { projectsDialog, projectsPage, shell, taskDialog, workspaceDialog } from "../support/objects.js";

const test = base.extend({
  cleanupTestRecords: [async ({ request }, use) => {
    let cleanup;
    await use((callback) => { cleanup = callback; });
    if (cleanup) await cleanup(request);
  }, { timeout: 120_000 }],
});

const people = [
  "Priya Raman", "Jonas Eriksen", "Hanna Virtanen", "Mateo Garcia", "Aisha Bello",
  "Felix Wagner", "Emma Dahl", "Kenji Sato", "Laila Karimi", "Daniel Okafor",
].map((name, index) => ({
  name,
  email: `${name.toLowerCase().replace(" ", ".")}@daymark.example`,
  initialRole: ["Manager", "Standard User", "Reader", "Administrator"][index % 4],
  role: ["Standard User", "Reader", "Administrator", "Manager"][index % 4],
  taskRole: ["Owner", "Responsible", "Contributor", "Reviewer", "Observer"][index % 5],
  hours: index + 1,
}));

test("measure ten member roles, project allocations and task assignments", async ({ page, request, cleanupTestRecords }, testInfo) => {
  test.setTimeout(240_000);
  await allure.epic("UI end-to-end");
  await allure.feature("Workspace member and project assignments");
  await allure.layer("e2e");

  const prefix = `E2E members ${randomUUID()}`;
  const projectNames = [`${prefix} A`, `${prefix} B`];
  const taskNames = [`${prefix} task A`, `${prefix} task B`];
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  const app = shell(page);
  const workspace = workspaceDialog(page, WORKSPACE);
  const projects = projectsPage(page);
  const projectForm = projectsDialog(page);
  let canRemoveMembers = false;

  async function getJson(url, params) {
    const response = await request.get(url, { headers, params });
    expect(response.status(), `GET ${url} should succeed`).toBe(200);
    return response.json();
  }
  const members = () => getJson(`/api/teams/${teamId}/members`);
  const projectList = () => getJson(`/api/teams/${teamId}/projects`);
  const resources = () => getJson(`/api/teams/${teamId}/project-resources`);
  const taskList = () => getJson("/api/tasks", { team_id: teamId, q: prefix });
  const memberRole = async (person) => (await members()).find((item) => item.email === person.email)?.role ?? null;
  const projectCount = async (name) => (await projectList()).filter((item) => item.name === name).length;
  const allocation = async (projectId, userId) => (await resources())
    .find((item) => item.project_id === projectId && item.user_id === userId)?.weekly_hours ?? null;
  const taskState = async (name) => {
    const matching = (await taskList()).filter((item) => item.title === name);
    expect(matching.length, `At most one task should match ${name}`).toBeLessThanOrEqual(1);
    if (!matching.length) return null;
    return {
      project: matching[0].project,
      assignments: Object.fromEntries(matching[0].assignments.map((item) => [item.display_name, item.role]).sort(([a], [b]) => a.localeCompare(b))),
    };
  };
  const snapshot = async () => {
    const [allMembers, allProjects, allResources, allTasks] = await Promise.all([members(), projectList(), resources(), taskList()]);
    const selectedMembers = allMembers.filter((item) => people.some((person) => person.email === item.email));
    const selectedProjects = allProjects.filter((item) => projectNames.includes(item.name));
    const projectIds = new Set(selectedProjects.map((item) => item.id));
    const selectedResources = allResources.filter((item) => projectIds.has(item.project_id));
    return {
      members: selectedMembers.length,
      roles: Object.fromEntries(["Administrator", "Manager", "Standard User", "Reader"].map(
        (role) => [role, selectedMembers.filter((member) => member.role === role).length],
      )),
      projects: selectedProjects.length,
      allocations: selectedResources.length,
      weeklyHours: selectedResources.reduce((sum, item) => sum + item.weekly_hours, 0),
      tasks: allTasks.filter((item) => taskNames.includes(item.title)).length,
      assignments: allTasks.filter((item) => taskNames.includes(item.title)).reduce((sum, item) => sum + item.assignments.length, 0),
    };
  };

  async function cleanup() {
    for (const task of (await taskList()).filter((item) => taskNames.includes(item.title))) {
      expect((await request.delete(`/api/tasks/${task.id}`, { headers })).status(), `Delete test task ${task.title}`).toBe(204);
    }
    for (const project of (await projectList()).filter((item) => projectNames.includes(item.name))) {
      expect((await request.delete(`/api/projects/${project.id}`, { headers })).status(), `Delete test project ${project.name}`).toBe(204);
    }
    if (canRemoveMembers) {
      for (const member of (await members()).filter((item) => people.some((person) => person.email === item.email))) {
        expect((await request.delete(`/api/teams/${teamId}/members/${member.user_id}`, { headers })).status(), `Remove test member ${member.display_name}`).toBe(204);
      }
    }
    const remaining = await snapshot();
    expect(remaining.tasks, "Cleanup should leave no test tasks").toBe(0);
    expect(remaining.projects, "Cleanup should leave no test projects or allocations").toBe(0);
    if (canRemoveMembers) expect(remaining.members, "Cleanup should leave no test memberships").toBe(0);
  }

  cleanupTestRecords(cleanup);
  await test.step("Exercise member and project assignments", async () => {
    await test.step("Verify the test accounts are not already workspace members", async () => {
      expect((await snapshot()).members, "Cleanup must never remove pre-existing memberships").toBe(0);
      canRemoveMembers = true;
      await page.goto("/");
      await expect(app.selWorkspace.locator("option:checked")).toHaveText(WORKSPACE);
      await app.btnWorkspace.click();
      await expect(workspace.dlg).toBeVisible();
    });

    await test.step("Add ten existing accounts and measure every role change", async () => {
      const baselineCount = Number(await workspace.txtMemberCount.innerText());
      for (const [index, person] of people.entries()) {
        await workspace.inpMember.fill(person.email);
        await workspace.selRole.selectOption(person.initialRole);
        await recordTransition(`Add member ${index + 1}: ${person.name}`, {
          read: () => memberRole(person),
          before: null,
          action: () => workspace.btnAddMember.click(),
          after: person.initialRole,
        });
        await expect(workspace.inpMember, "The add-member form should reset before the next addition").toHaveValue("");
        await expect(workspace.selMemberRole(person.name)).toHaveValue(person.initialRole);
        await expect(workspace.txtMemberCount).toHaveText(String(baselineCount + index + 1));
        await recordTransition(`Change role ${index + 1}: ${person.name}`, {
          read: () => memberRole(person),
          before: person.initialRole,
          action: () => workspace.selMemberRole(person.name).selectOption(person.role),
          after: person.role,
        });
        await expect(workspace.selMemberRole(person.name)).toHaveValue(person.role);
      }
      await testInfo.attach("Ten workspace members and roles", { body: await workspace.dlg.screenshot(), contentType: "image/png" });
      await workspace.btnClose.click();
    });

    const memberIds = new Map((await members()).map((member) => [member.email, member.user_id]));
    for (const [projectIndex, projectName] of projectNames.entries()) {
      await test.step(`Create project ${projectIndex + 1} and allocate five members`, async () => {
        await app.btnProjects.click();
        await projects.btnNewProject.click();
        await projectForm.field("Project name").fill(projectName);
        await recordTransition(`Create project ${projectIndex + 1}`, {
          read: () => projectCount(projectName),
          before: 0,
          action: () => projectForm.btnCreate.click(),
          after: 1,
        });
        await expect(projects.row(projectName)).toBeVisible();
        const projectId = (await projectList()).find((item) => item.name === projectName).id;
        await projects.row(projectName).click();
        for (const person of people.slice(projectIndex * 5, projectIndex * 5 + 5)) {
          const userId = memberIds.get(person.email);
          expect(userId, `${person.name} should have a user id`).toBeDefined();
          await projectForm.selResourceMember.selectOption({ label: person.name });
          await projectForm.inpResourceHours.fill(String(person.hours));
          await recordTransition(`Allocate ${person.name} to project ${projectIndex + 1}`, {
            read: () => allocation(projectId, userId),
            before: null,
            action: () => projectForm.btnAddResource.click(),
            after: person.hours,
          });
          await expect(projectForm.inpMemberHours(person.name)).toHaveValue(String(person.hours));
          await expect(projectForm.rowResource(person.name)).toBeVisible();
          await expect(projectForm.selResourceMember, "The resource form should reset before the next allocation").toHaveValue("");
        }
        const group = people.slice(projectIndex * 5, projectIndex * 5 + 5);
        const total = group.reduce((sum, person) => sum + person.hours, 0);
        await expect(projectForm.secResources).toContainText(`Project allocation: ${total} h/week`);
        await testInfo.attach(`Project ${projectIndex + 1} resources`, { body: await projectForm.dlg.screenshot(), contentType: "image/png" });
        await projectForm.btnClose.click();
      });

      await test.step(`Create project ${projectIndex + 1} task with five distinct roles`, async () => {
        await app.lnkTasks.click();
        await app.btnNewTask.click();
        const form = taskDialog(page, "new");
        await form.inpTitle.fill(taskNames[projectIndex]);
        await form.inpStart.fill(isoDate(0));
        await form.inpDue.fill(isoDate(10));
        await form.selProject.selectOption({ label: projectName });
        if (await form.chkAssignee("Ava Lindqvist").isChecked()) await form.chkAssignee("Ava Lindqvist").uncheck();
        const group = people.slice(projectIndex * 5, projectIndex * 5 + 5);
        for (const person of group) {
          await form.chkAssignee(person.name).check();
          await form.selAssigneeRole(person.name).selectOption(person.taskRole);
        }
        await testInfo.attach(`Project ${projectIndex + 1} task assignments`, { body: await form.dlg.screenshot(), contentType: "image/png" });
        await recordTransition(`Create task with project ${projectIndex + 1} assignments`, {
          read: () => taskState(taskNames[projectIndex]),
          before: null,
          action: () => form.btnSave.click(),
          after: {
            project: projectName,
            assignments: Object.fromEntries(group.map((person) => [person.name, person.taskRole]).sort(([a], [b]) => a.localeCompare(b))),
          },
        });
        await expect(form.dlg).toBeHidden();
      });
    }

    await test.step("Verify persisted metrics and UI after reload", async () => {
      const expected = {
        members: 10, roles: { Administrator: 2, Manager: 2, "Standard User": 3, Reader: 3 },
        projects: 2, allocations: 10, weeklyHours: 55, tasks: 2, assignments: 10,
      };
      const actual = await snapshot();
      await testInfo.attach("Assignment verification metrics", {
        body: JSON.stringify({ expected, actual }, null, 2), contentType: "application/json",
      });
      expect(actual, "All member, role, project, allocation and assignment totals must match").toStrictEqual(expected);
      await page.reload();
      await app.btnWorkspace.click();
      for (const person of people) await expect(workspace.selMemberRole(person.name)).toHaveValue(person.role);
      await attachScreenshot(page, "Persisted workspace roles after reload");
      await workspace.btnClose.click();
      await app.btnProjects.click();
      for (const [index, projectName] of projectNames.entries()) {
        const group = people.slice(index * 5, index * 5 + 5);
        expect(await taskState(taskNames[index]), `Project ${index + 1} task roles should persist`).toStrictEqual({
          project: projectName,
          assignments: Object.fromEntries(group.map((person) => [person.name, person.taskRole]).sort(([a], [b]) => a.localeCompare(b))),
        });
        await projects.row(projectName).click();
        for (const person of group) {
          await expect(projectForm.inpMemberHours(person.name)).toHaveValue(String(person.hours));
        }
        await projectForm.btnClose.click();
      }
    });

    await test.step("Remove test records and verify the clean state", async () => {
      await recordTransition("Cleanup members, projects and assignments", {
        read: snapshot,
        action: cleanup,
        after: {
          members: 0, roles: { Administrator: 0, Manager: 0, "Standard User": 0, Reader: 0 },
          projects: 0, allocations: 0, weeklyHours: 0, tasks: 0, assignments: 0,
        },
      });
      await page.reload();
      await projects.inpSearchProjects.fill(prefix);
      for (const name of projectNames) await expect(projects.row(name)).toHaveCount(0);
      await expect(projects.txtEmpty).toBeVisible();
      await attachScreenshot(page, "Cleanup - projects removed");
      await app.btnWorkspace.click();
      for (const person of people) await expect(workspace.selMemberRole(person.name)).toHaveCount(0);
      await attachScreenshot(page, "Cleanup - workspace memberships removed");
      await workspace.btnClose.click();
    });
  });
});
