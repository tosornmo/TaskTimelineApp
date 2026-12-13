# E2E test objects and flows

The object repository in [`support/objects.js`](./support/objects.js) provides Playwright **locators**, grouped by screen or dialog. A factory takes a Playwright `page` (or, for `taskRow`, a row locator) and returns locators. Locators are lazy: create them before the element appears and use Playwright assertions to wait for it. They do not click or change data until the test calls an action.

## Naming standard

Use a short type prefix followed by descriptive `camelCase`: `btnSave`, `inpTitle`, `selWorkspace`. Factory names describe the screen, e.g. `tasks(page)`. Parameterized locators are functions, e.g. `task.chkAssignee("Noah Berg")`.

| Prefix | Meaning | Example |
| --- | --- | --- |
| `btn`, `lnk` | Button, link | `btnNewTask`, `lnkReports` |
| `inp`, `sel`, `chk` | Input or textarea, select, checkbox | `inpTitle`, `selStatus`, `chkCompleted` |
| `dlg`, `sec`, `grp` | Dialog, section, group | `dlg`, `secEffort`, `grpRange` |
| `row`, `tab`, `txt`, `msg` | Repeated row, tab, text, message | `rowTask(title)`, `tabScope("All")`, `txtStatus`, `msgError` |

Prefer role and label locators, scoped to the relevant dialog or section. CSS classes are used where the app exposes no unique accessible name (for example task rows). When adding a control, add a named locator to its existing factory, use it in a real test, and update this inventory. Do not copy selectors into individual tests. `field(label)` handles controls wrapped by labels with extra text; it picks the first input, select, or textarea under the matching label. Use a more specific locator if a label contains multiple controls.

## Object inventory

All factories below come from `../support/objects.js` when imported by a test in `e2e/tests/`. Dialog and conditional controls exist only while open, and some controls require an appropriate role or task state.

| Factory | Useful objects |
| --- | --- |
| `auth(page)` | `inpEmail`, `inpPassword`, `inpName`, `btnSignIn`, `btnRegister`, `btnCreateAccount`, `btnLoginMode`, `msgError` |
| `shell(page)` | `selWorkspace`, `btnWorkspace`, `lnkOverview`, `lnkTasks`, `lnkBoard`, `lnkTimeline`, `lnkReports`, `btnProjects`, `lnkCapacity`, `btnConfig`, `btnAudit`, `btnSignOut`, `btnNewTask`, `btnNotifications`, `msgError` |
| `overview(page)` | `sec`, `secSummary`, `card(label)` |
| `board(page)` | `grpWhose`, `btnMine`, `btnEveryone`, `inpSearch`, `secProject(name)`, `secColumn(status, project = "No project")`, `txtColumnCount(status, project)`, `cardTask(title)`, `selStatus(title)`, `msgError`, `msgStatus` |
| `tasks(page)` | `sec`, `grpWhose`, `btnMine`, `btnEveryone`, `inpSearch`, `btnFilters`, `dlgFilters`, `filter(label)`, `btnFilterDone`, `selSort`, `selSavedView`, `btnSaveView`, `inpViewName`, `btnSave`, `btnDeleteView`, `tabScope(name)`, `txtScopeCount(name)`, `rowTask(title)`, `txtEmpty`, `msgError` |
| `taskRow(row, title)` | `row`, `btnOpen`, `btnDelete`, `btnComplete`, `btnReopen`, `txtStatus`, `txtPriority` |
| `taskDialog(page, mode)` | `dlg`, `field(label)`, `inpTitle`, `inpDetails`, `inpStart`, `inpDue`, `selStatus`, `selPriority`, `inpResponsible`, `inpCategory`, `selProject`, `selDepartment`, `inpProgram`, `inpEstimate`, `inpRemaining`, `selType`, `selRisk`, `selRiskCategory`, `selImpact`, `selProbability`, `selRiskOwner`, `inpMitigation`, `inpProgress`, `chkAssignee(name)`, `selAssigneeRole(name)`, `btnSave`, `btnCancel`, `btnClose`, `msgError` |
| `taskDialog` (existing task) | `secEffort`, `inpHours`, `inpWorkNote`, `btnLogEffort`, `rowEffort`, `secActivity`, `inpComment`, `btnComment`, `secDependencies`, `inpDependencySearch`, `selDependencyTask`, `selRelationship`, `btnAddDependency`, `btnRemoveDependency(title)`, `secApproval`, `inpApprovalNote`, `btnRequestClosure`, `rowApproval` |
| `timeline(page)` | `grpWhose`, `btnMine`, `btnEveryone`, `grpRange`, `btnRange(name)`, `btnPrevious`, `btnToday`, `btnNext`, `chkCompleted`, `btnProject(name)` |
| `reports(page)` | `sec`, `metric(label)`, `statusCount(status)`, `rowTask(title)`, `btnReport(name)`, `btnExcel`, `btnCsv`, `btnPrint`, `msgError` |
| `workspaceDialog(page, name)` | `dlg`, `btnClose`, `txtMemberCount`, `inpMember`, `selRole`, `btnAddMember`, `selMemberRole(name)`, `btnRemoveMember(name)`, `inpWorkspace`, `btnCreate`, `msgError` |
| `projectsPage(page)` | `tabProjects`, `tabDepartments`, `inpSearchProjects`, `inpSearchDepartments`, `btnNewProject`, `btnNewDepartment`, `row(name)`, `txtEmpty` |
| `projectsDialog(page)` | `dlg`, `btnClose`, `field(label)` (project form), `btnCreate`, `btnSave`, `btnDelete`, `msgError`, `secResources`, `selResourceMember`, `inpResourceHours`, `btnAddResource`, `inpMemberHours(name)`, `rowResource(name)` |
| `departmentDialog(page, mode)` | `dlg`, `inpName`, `btnCreate`, `btnSave`, `btnDelete`, `msgError` |
| `capacityPage(page)` | `dlg` (member capacity region, not a dialog), `rowMember(name)`, `inpHours(row)`, `btnSave(row)`, `msgError` |
| `configDialog(page)` | `dlg`, `field(label)`, `chk(label)`, `btnSave`, `btnCancel`, `btnClose`, `msgError` |
| `auditDialog(page)` | `dlg`, `btnClose`, `rowEvent` |
| `notifications(page)` | `sec`, `btnMarkAll`, `btnNotification(text)`, `msgError` |

`taskDialog(page, "new")` targets the creation dialog; omit the mode or use `"edit"` for an existing task. The edit-only sections are not present when creating a task. `taskRow` receives the locator returned by `tasks(page).rowTask(title)`, not a page. Report names include `Overview`, `Task status`, `Completion`, `Resource utilization`, `Risk`, and `SLA`.

`capacity-planning.spec.js` exercises the dedicated Capacity route, effective-dated NOK rates, budgets, dated task logging, independent time corrections, weekly/monthly/quarterly burndown, persistence, employee-only time access and rejected corrections. Project-board tests expand swimlanes before accessing their status columns and reject cross-project dragging. Run visibly with `npx playwright test --headed`.

## Create a simple test flow

1. Follow the [setup instructions](../README.md#6-test), including `npx playwright install chromium`.
2. Add a `*.spec.js` file under `e2e/tests/`. The `chromium` project automatically runs the `setup` project first, which signs in as the seeded demo administrator and selects Northwind. Its browser context starts with that stored session.
3. Every test must set Allure epic `UI end-to-end`, a descriptive feature, and layer `e2e` so it appears in the E2E report group and testing pyramid. For files covering one feature, set these in `test.beforeEach` (see `tests/capacity-planning.spec.js`); for mixed-feature files, set them at the start of each test. Import `test` and `expect` from `../support/coverage.js` (not `@playwright/test`) so `npm run test:coverage` can collect browser coverage. Use factories for locators, `test.step` for meaningful actions, and `expect` with a descriptive message for observable outcomes. Playwright reports that message with the expected and actual values. This read-only example searches for a unique non-existent task:

   ```js
   import { expect, test } from "../support/coverage.js";
   import * as allure from "allure-js-commons";
   import { shell, tasks } from "../support/objects.js";

   test("search for a missing task", async ({ page }) => {
     await allure.epic("UI end-to-end");
     await allure.feature("Task search");
     await allure.layer("e2e");
     const app = shell(page);
     const list = tasks(page);
     const title = `Missing task ${Date.now()}`;

     await test.step("Open all workspace tasks", async () => {
       await page.goto("/#tasks");
       await expect(app.selWorkspace.locator("option:checked"), "Search should use the selected workspace").toHaveText("Northwind Operations");
       await list.btnEveryone.click();
       await list.tabScope("All").click();
     });
     await test.step("Search and verify the result", async () => {
       await list.inpSearch.fill(title);
       await expect(list.rowTask(title), "Searching for a nonexistent task should return no rows").toHaveCount(0);
       await expect(page.getByText("Nothing matches just yet."), "An empty search should show the no-results message").toBeVisible();
     });
   });
   ```

4. Run `npm run test:e2e -- e2e/tests/your-flow.spec.js` (optionally add `--headed`). Run `npm run test:all` to include all layers and generate the Allure report, then `npm run allure:open`.

See [`tests/task-lifecycle.spec.js`](./tests/task-lifecycle.spec.js) for a create/update/delete flow with UI and API assertions, and [`tests/object-repository.spec.js`](./tests/object-repository.spec.js) for examples across screens. Shared helpers in [`support/daymark.js`](./support/daymark.js) provide `openTasksPage`, `findTaskRow`, `openTask`, `daymarkApi`, `isoDate`, and `attachScreenshot`.

Use `recordTransition` from [`support/daymark.js`](./support/daymark.js) to record relevant values before and after an action. Pass a `read` function, an `action`, and the expected `before` and `after` values; when the initial value varies, omit `before` to record it as a measured baseline. For read-only or rejected actions, verify that the relevant value remains unchanged. Comparisons are type-strict, including nested values, and the JSON attachment records values, types and pass/fail results. Only record non-sensitive test data.

[`tests/task-counts.spec.js`](./tests/task-counts.spec.js) records a baseline for each checked count, then compares both the total and the change from the previous review after creating each task and moving one to Completed. Each review prints and attaches its baseline, previous value, expected and actual changes and counts, and pass/fail results. Highlighted screenshots cover the project, forms, counts, task statuses, and cleanup. Cleanup is also retried in teardown if the test fails. Run it with `npm run test:e2e -- e2e/tests/task-counts.spec.js` and view the attachments with `npx playwright show-report`.

[`tests/member-project-assignments.spec.js`](./tests/member-project-assignments.spec.js) adds ten existing demo accounts to Northwind, changes their workspace roles, allocates them across two new projects, and assigns them to project tasks with five task roles. Each change has before/after API evidence; aggregate metrics, reload checks, and screenshots verify persistence. The test removes its tasks, projects, allocations, and memberships even after failure. The seeded accounts themselves remain unchanged. Run with `npm run test:e2e -- e2e/tests/member-project-assignments.spec.js`.

## Data, isolation, and troubleshooting

- Playwright starts its own API and frontend on ports 8100 and 5190 by default; the API seeds a fresh SQLite database in `e2e/.data/` for each run. It does not use the development database. The test run shares that database between tests, while each test gets a fresh browser context based on the saved login. Use unique names and clean up records you create; do not rely on another test's changes. The existing lifecycle suite is deliberately serial because its five tests share one task.
- Use `E2E_API_PORT` and `E2E_WEB_PORT` if those ports are occupied, and `E2E_PYTHON` to select another Python executable. The API client helper uses the saved demo session and the Playwright request fixture.
- Use assertions such as `toBeVisible`, `toHaveText`, and `toHaveCount` instead of fixed sleeps. Avoid relying on seeded task counts or dates, which can vary with the run date. Task lists default to **My tasks**; use `btnEveryone` when searching the entire workspace.
- The setup state in `e2e/.auth/` contains a token and must not be committed. Use demo accounts only; never put real credentials in tests. Failed browser runs retain traces, screenshots, and video in `test-results/`; the Playwright HTML report is available with `npx playwright show-report`.
