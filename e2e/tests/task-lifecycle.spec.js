import { expect, test } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import {
  DEMO_ADMIN,
  WORKSPACE,
  attachScreenshot,
  daymarkApi,
  findTaskRow,
  isoDate,
  openTask,
  openTasksPage,
  recordTransition,
} from "../support/daymark.js";
import { shell, taskDialog, taskRow } from "../support/objects.js";

// The five tests follow one task through its lifecycle, so they share state and run in order.
test.describe.configure({ mode: "serial" });

const runId = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const TASK = {
  title: `E2E rollout checklist ${runId}`,
  description: "Prepare the go-live checklist for the customer portal refresh and agree owners for each step.",
  dueDate: isoDate(10),
  priority: "High",
  category: "Support",
  project: "Customer Portal Refresh",
  department: "Customer Service",
  responsiblePerson: "Noah Berg",
  riskLevel: "Medium",
  assignees: [
    { name: "Noah Berg", role: "Responsible" },
    { name: "Omar Haddad", role: "Contributor" },
  ],
};

let taskId;

test.beforeEach(async ({ page }) => {
  await allure.epic("UI end-to-end");
  await allure.feature("Task lifecycle");
  await allure.layer("e2e");
  await allure.owner(DEMO_ADMIN.name);
  await allure.tags("e2e", "ui", WORKSPACE);
  await allure.parameter("Task title", TASK.title);
  await openTasksPage(page);
});

test.describe("Task lifecycle", () => {
  test("create a task with details and responsible users", async ({ page, request }) => {
    await allure.story("Create task");
    await allure.severity("critical");
    await allure.description("Creates a task in the seeded Northwind workspace, fills in the details and assigns existing demo users.");
    const api = daymarkApi(request);

    const form = taskDialog(page, "new");
    const { dlg: dialog } = form;
    await test.step("Open the new task form", async () => {
      await shell(page).btnNewTask.click();
      await expect(dialog, "The new-task dialog should open").toBeVisible();
    });

    await test.step("Fill in task information", async () => {
      await form.inpTitle.fill(TASK.title);
      await form.inpDetails.fill(TASK.description);
      await form.inpDue.fill(TASK.dueDate);
      await form.selPriority.selectOption(TASK.priority);
      await form.inpResponsible.fill(TASK.responsiblePerson);
      await form.inpCategory.fill(TASK.category);
      await form.selProject.selectOption({ label: TASK.project });
      await expect(form.selDepartment.locator("option:checked"), "The selected project should populate its department").toHaveText(TASK.department);
      await form.selRisk.selectOption(TASK.riskLevel);
    });

    await test.step("Assign responsible users from the demo data", async () => {
      for (const assignee of TASK.assignees) {
        await form.chkAssignee(assignee.name).check();
        await form.selAssigneeRole(assignee.name).selectOption(assignee.role);
      }
      await attachScreenshot(page, "Filled-in task form");
    });

    await test.step("Save the task", async () => {
      await recordTransition("Create lifecycle task", {
        read: async () => (await api.findTasks(TASK.title)).filter((task) => task.title === TASK.title).length,
        before: 0,
        action: () => form.btnSave.click(),
        after: 1,
      });
      await expect(dialog, "Saving the task should close the dialog").toBeHidden();
    });

    await test.step("The task appears in the task list", async () => {
      const row = await findTaskRow(page, TASK.title);
      await expect(row, "The task list should contain exactly one matching task").toHaveCount(1);
      await expect(taskRow(row, TASK.title).txtStatus, "The new task should start as Open").toHaveText("Open");
      await expect(taskRow(row, TASK.title).txtPriority, "The list should show the selected priority").toHaveText(TASK.priority);
      await expect(row, "The list should show the selected project").toContainText(TASK.project);
      await attachScreenshot(page, "Task in list");
    });

    await test.step("The backend stored every field and assignment", async () => {
      const [task] = await api.findTasks(TASK.title);
      expect(task, "The API should return the details saved in the task form").toMatchObject({
        title: TASK.title,
        description: TASK.description,
        status: "Open",
        due_date: TASK.dueDate,
        priority: TASK.priority,
        responsible_person: TASK.responsiblePerson,
        category: TASK.category,
        project: TASK.project,
        department: TASK.department,
        risk_level: TASK.riskLevel,
      });
      const roles = Object.fromEntries(task.assignments.map((item) => [item.display_name, item.role]));
      for (const assignee of TASK.assignees) {
        expect(roles[assignee.name], `${assignee.name} should have the selected assignment role`).toBe(assignee.role);
      }
      taskId = task.id;
      await allure.parameter("Task id", String(taskId));
    });
  });

  test("change the task status", async ({ page, request }) => {
    await allure.story("Update status");
    await allure.severity("critical");
    const api = daymarkApi(request);
    const { row, dialog } = await openTask(page, TASK.title);
    const form = taskDialog(page);

    await test.step("Move the task from Open to In Progress", async () => {
      await expect(form.selStatus, "The task should be Open before the status change").toHaveValue("Open");
      await recordTransition("Lifecycle task status", {
        read: async () => (await (await api.getTask(taskId)).json()).status,
        before: "Open",
        action: async () => {
          await form.selStatus.selectOption("In Progress");
          await form.btnSave.click();
        },
        after: "In Progress",
      });
      await expect(dialog, "Saving the status should close the dialog").toBeHidden();
    });

    await test.step("The list shows the new status", async () => {
      await expect(taskRow(row, TASK.title).txtStatus, "The list should show the updated status").toHaveText("In Progress");
      await attachScreenshot(page, "Status in list");
    });

    await test.step("The change is recorded in the task activity", async () => {
      await openTask(page, TASK.title);
      await expect(taskDialog(page).selStatus, "The reopened task should retain its updated status").toHaveValue("In Progress");
      await expect(taskDialog(page).secActivity, "The activity history should record the status change").toContainText(/updated [^\n]*status/);
      await attachScreenshot(page, "Status change in activity");
    });

    await test.step("The backend reports the new status", async () => {
      const response = await api.getTask(taskId);
      expect((await response.json()).status, "The API should persist the In Progress status").toBe("In Progress");
    });
  });

  test("add workload to the task", async ({ page, request }) => {
    await allure.story("Plan workload");
    await allure.severity("normal");
    const api = daymarkApi(request);
    const { dialog } = await openTask(page, TASK.title);
    const form = taskDialog(page);

    await test.step("Set estimated and remaining effort", async () => {
      await recordTransition("Planned task effort", {
        read: async () => {
          const task = await (await api.getTask(taskId)).json();
          return { estimate: task.estimated_effort_hours, remaining: task.remaining_effort_hours };
        },
        action: async () => {
          await form.inpEstimate.fill("8");
          await form.inpRemaining.fill("6");
          await form.btnSave.click();
        },
        after: { estimate: 8, remaining: 6 },
      });
      await expect(dialog, "Saving planned effort should close the dialog").toBeHidden();
    });

    await test.step("The effort summary shows the planned workload", async () => {
      await openTask(page, TASK.title);
      await expect(form.secEffort, "The summary should show the saved estimate and remaining effort").toContainText("Estimated 8 h · Remaining 6 h · Logged 0 h");
      await expect(form.inpEstimate, "The reopened estimate should be 8 hours").toHaveValue("8");
      await attachScreenshot(page, "Planned workload");
    });

    await test.step("The backend stored the workload", async () => {
      const task = await (await api.getTask(taskId)).json();
      expect(task.estimated_effort_hours, "The API should store an 8-hour estimate").toBe(8);
      expect(task.remaining_effort_hours, "The API should store 6 remaining hours").toBe(6);
    });
  });

  test("change the time spent on the task", async ({ page, request }) => {
    await allure.story("Log time spent");
    await allure.severity("normal");
    const api = daymarkApi(request);
    await openTask(page, TASK.title);
    const form = taskDialog(page);
    const effort = form.secEffort;

    const logEffort = async (hours, note) => {
      await form.inpHours.fill(hours);
      await form.inpWorkNote.fill(note);
      await form.btnLogEffort.click();
    };

    await test.step("Log 1.5 hours", async () => {
      await recordTransition("First effort entry", {
        read: async () => {
          const task = await (await api.getTask(taskId)).json();
          return { logged: task.actual_effort_hours, remaining: task.remaining_effort_hours };
        },
        before: { logged: 0, remaining: 6 },
        action: () => logEffort("1.5", "Drafted the rollout checklist"),
        after: { logged: 1.5, remaining: 4.5 },
      });
      await expect(effort, "After logging 1.5 hours, remaining and logged totals should update").toContainText("Remaining 4.5 h · Logged 1.5 h");
      await expect(form.rowEffort, "The first time entry should appear").toHaveCount(1);
    });

    await test.step("Log another 2 hours", async () => {
      await recordTransition("Second effort entry", {
        read: async () => {
          const task = await (await api.getTask(taskId)).json();
          return { logged: task.actual_effort_hours, remaining: task.remaining_effort_hours };
        },
        before: { logged: 1.5, remaining: 4.5 },
        action: () => logEffort("2", "Reviewed the checklist with Noah"),
        after: { logged: 3.5, remaining: 2.5 },
      });
      await expect(effort, "After logging another 2 hours, totals should reflect both entries").toContainText("Remaining 2.5 h · Logged 3.5 h");
      await expect(form.rowEffort, "Both time entries should appear").toHaveCount(2);
      await expect(form.rowEffort.first(), "The latest entry should show 2 hours logged by Ava").toContainText(/2 h · Ava Lindqvist/);
      await attachScreenshot(page, "Logged time");
    });

    await test.step("Time spent is kept after reopening", async () => {
      await form.btnClose.click();
      await openTask(page, TASK.title);
      await expect(form.secEffort, "The reopened task should retain the effort totals").toContainText("Estimated 8 h · Remaining 2.5 h · Logged 3.5 h");
      await expect(form.inpRemaining, "The reopened task should retain 2.5 remaining hours").toHaveValue("2.5");
    });

    await test.step("The backend totals the logged hours", async () => {
      const task = await (await api.getTask(taskId)).json();
      expect(task.actual_effort_hours, "The API should total 3.5 logged hours").toBe(3.5);
      expect(task.remaining_effort_hours, "The API should report 2.5 remaining hours").toBe(2.5);
      const entries = await api.effortEntries(taskId);
      expect(entries.map((entry) => entry.hours).sort(), "The API should retain both individual time entries").toEqual([1.5, 2]);
    });
  });

  test("delete the task", async ({ page, request }) => {
    await allure.story("Delete task");
    await allure.severity("critical");
    const api = daymarkApi(request);
    const row = await findTaskRow(page, TASK.title);
    await expect(row, "The task should exist before deletion").toHaveCount(1);

    await test.step("Delete the task and confirm", async () => {
      page.once("dialog", async (confirm) => {
        expect(confirm.type(), "Deleting a task should request confirmation").toBe("confirm");
        await confirm.accept();
      });
      await recordTransition("Delete lifecycle task", {
        read: async () => (await api.getTask(taskId)).status(),
        before: 200,
        action: () => taskRow(row, TASK.title).btnDelete.click(),
        after: 404,
      });
    });

    await test.step("The task is gone from the list", async () => {
      await expect(row, "The deleted task should no longer appear in the list").toHaveCount(0);
      await expect(page.getByText("Nothing matches just yet."), "The empty search result should be visible").toBeVisible();
      await attachScreenshot(page, "Task removed");
    });

    await test.step("The backend no longer returns the task", async () => {
      expect((await api.getTask(taskId)).status(), "Fetching the deleted task should return HTTP 404").toBe(404);
      expect(await api.findTasks(TASK.title), "Searching the API should not find the deleted task").toHaveLength(0);
    });
  });
});
