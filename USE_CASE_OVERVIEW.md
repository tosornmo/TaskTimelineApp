# Task management use case overview

## Purpose and scope

This is a working overview for reviewing Daymark against the **Task Management Solution, Business and System Requirements Specification v1.0** supplied in the conversation. It describes desired outcomes, not a promise that every detail is implemented. Use the review points to agree changes before revising the solution.

The original specification includes Phase 1, suggested Phase 2 and Phase 3 features, and operational requirements. Entra ID, OIDC/SSO and MFA were explicitly deferred by the project owner. They remain documented as deferred requirements, not current priorities.

**Status key**

- **Available**: the repository contains support for the core use case; this is not a full acceptance sign-off.
- **Partial**: some capability exists, but a stated requirement is missing, different, or needs a decision.
- **Not implemented**: no corresponding implementation was identified in this review.
- **Deferred**: explicitly postponed or identified as a future feature.
- **Unverified**: requires operational or acceptance evidence, not just code.

Status is an initial source-and-documentation review, not a complete audit or proof that all paths work. A workspace in the application corresponds roughly to a team in the requirements; the intended distinction should be confirmed.

## Actors

| Actor | Goal and intended access |
| --- | --- |
| Administrator | Manage users and workspace configuration, oversee data, workflows, notifications and integrations. |
| Manager | Monitor team work and capacity, reassign tasks, view reports and approve closures. |
| Standard user | Create tasks, execute and update their work, record effort and follow up. |
| Reader | View tasks and reports and export information without editing. |
| Risk owner | Assess and mitigate an assigned task or project risk; this is a responsibility, not necessarily a workspace role. |
| Notification worker | Check for reminders and escalations and deliver configured notifications. |
| External consumer | Use authorized APIs or future integrations to exchange task and reporting data. |
| Operations administrator | Run, secure, monitor, back up and restore the service. |

Roles are workspace-specific in the current solution. A standard user can edit tasks they created or are assigned to; managers and administrators can manage workspace tasks. The distinction between task **Owner**, **Responsible**, **Contributor**, **Reviewer** and **Observer** and workspace roles should be agreed, including whether every task assignment role grants edit access.

## Use cases

Each use case below includes the business outcome, a typical flow, the main review or exception points, and an initial status.

### Access and organization

**UC-01 — Sign in and access a workspace**  
**Actors:** All users. **Requirements:** 9, 12.  
Register or sign in locally, enter a workspace in which the user is a member, and see permitted information and actions. Reject invalid credentials and access outside the user's workspace.

- **Status: Partial.** Local authentication and workspace membership checks exist. The current access token is an application-specific signed token, not JWT/OAuth2. Entra ID, SSO and MFA are deferred. Verify password policy, authentication logging and deployment security separately.

**UC-02 — Manage users, roles and workspace structure**  
**Actors:** Administrator, Manager. **Requirements:** 3.1, 9.  
Create a workspace, add registered members, manage workspace roles, and organize work using departments, projects and programs. Prevent unauthorized administration and avoid leaving a workspace without an administrator.

- **Status: Partial.** Workspaces, membership, roles, departments and projects are supported; users must register before being added and invitation emails are not implemented. Projects, departments and project resource allocations are detailed in UC-20–24. Review whether manager administration rights and per-workspace access meet the intended administrator/manager boundaries.

### Task lifecycle

**UC-03 — Create a task or draft**  
**Actors:** Administrator, Manager, Standard user. **Requirements:** 3.1, 3.2.  
Create a task with title, description, owner, responsible person, creation and due dates, and priority; optionally add category, project, program, department, risk, tags, parent task or attachments. Save as Draft or submit it for work. The system generates a unique ID and validates the applicable fields.

- **Status: Partial.** Creation, IDs, dates, priority, Draft and organizational/risk fields exist. The API requires a title, start date and due date, but allows an empty description and does not require an explicitly selected responsible person. Owner assignment defaults to the creator when assignments are omitted. Priority has a default. Tags, parent tasks and attachments were not identified. Program is associated with a project rather than a standalone task field.
- **Review:** Agree whether Draft has relaxed validation, whether start date is mandatory, and what “task creation in less than 30 seconds” measures.

**UC-04 — Assign and reassign responsibility**  
**Actors:** Administrator, Manager; assigned users. **Requirements:** 3.3, 7.  
Assign one or more workspace members as Owner, Responsible, Contributor, Reviewer or Observer; reassign as work changes. Preserve assignment history and notify affected users. Reject invalid members or unauthorized changes.

- **Status: Partial.** Role-based assignments, assignment history and assignment notifications exist. Only managers and administrators can explicitly assign or reassign members; confirm whether standard users should be able to assign on creation and what each assignment role permits. Confirm notification recipients and behavior for removed assignees.

**UC-05 — Execute, update and follow up work**  
**Actors:** Task participants, Manager, Administrator. **Requirements:** 3.2, 3.5, 4.1.  
Edit details, ownership, dates, priority and status; record progress and add comments, follow-up updates and escalations. See a chronological task history with the actor and time.

- **Status: Partial.** Task edits, comments, progress and history exist. Review whether comments and status changes adequately represent action logs, progress reports and manual escalations; attachments are not implemented. Confirm which changes must be recorded and retained.

**UC-06 — Move through the workflow, complete and close**  
**Actors:** Task participants, Manager, Administrator. **Requirements:** 3.2, 3.4, 8.  
Move a task through permitted statuses, resolve blockers, complete work, and close or cancel it. When configured, request approval and have a different Manager or Administrator approve or reject closure. Reject disallowed transitions, unmet progress requirements and dependency conflicts; permit authorized reopening.

- **Status: Available** for configurable transitions, dependency gates, optional 100% completion and closure approval. Validate the required behavior for every status, cancellation, reopening, rejection and approval against business policy.
- **Statuses to review:** Draft, Open, Assigned, In Progress, Waiting, Blocked, On Hold, Completed, Closed and Cancelled.

**UC-07 — Manage dependencies and dependency chains**  
**Actors:** Task participants, Manager. **Requirements:** 3.4.  
Link tasks using Finish-to-Start, Start-to-Start, Finish-to-Finish, Blocked By or Related To. View upstream and downstream chains and conflicts; prevent invalid transitions and circular prerequisite relationships.

- **Status: Available** for dependency links, chains and conflict/transition checks. Agree the exact scheduling and closure semantics of each dependency type, including cross-workspace behavior.

**UC-08 — Record effort and manage capacity**  
**Actors:** Task participants, Manager, Administrator. **Requirements:** 4.1, 4.2, 5.  
Enter estimated and remaining hours, log actual hours, configure weekly capacity for members, and compare planned work and actual effort with capacity. Highlight overload.

- **Status: Partial.** Effort entries, capacity and overload calculations exist. Planned remaining effort is allocated across non-Observer assignees; reported actual effort uses the last seven days. Project resource allocations are separate weekly commitments and do not alter task-effort utilization (UC-23–24). The requirements also call for planned and actual finish dates: the task has a due date and reports infer completion from history, but an explicit actual finish date was not identified. Agree time periods, allocation and historical capacity rules.

**UC-09 — Find and view tasks**  
**Actors:** All users. **Requirements:** 10.  
Search task text, filter by status, priority, owner, responsible person, team/workspace, department, project, due date, category and risk, and save a personal view. Open an individual task and its history.

- **Status: Partial.** Search, filters and personal saved views exist. Workspace selection scopes the data; confirm the user experience and semantics for responsible-person filtering and full-text search against the specification. Verify every required filter in both API and UI.

### Risks, monitoring and reporting

**UC-10 — Identify and manage risk**  
**Actors:** Risk owner, Manager, Administrator. **Requirements:** 5.  
Assess task and project risks using level, impact, probability, mitigation and owner. Identify schedule, resource, technical, financial, operational and dependency risks. See overdue, near-due, blocked and overloaded work and follow up mitigation.

- **Status: Partial.** Task and project risk information, risk reporting and operational indicators exist. Task risk category is supported; confirm whether project risk needs its own category and whether automatic indicators must create or change formal risk records.

**UC-11 — Monitor executive and operational dashboards**  
**Actors:** Manager, Administrator, Standard user. **Requirements:** 4.2, 6.  
See totals, open/completed/overdue/blocked work, priority, status, teams, severity and trends; view personal tasks, due-this-week work and recent updates. Investigate bottlenecks and drill into relevant tasks.

- **Status: Partial.** Dashboard, task summaries and reports exist. Confirm each requested measure, dashboard audience, drill-down and scope, particularly cross-team management visibility. Availability of a metric in the API does not by itself establish the required dashboard experience.

**UC-12 — Produce and export reports**  
**Actors:** Reader, Standard user, Manager, Administrator. **Requirements:** 4.2, 6.  
Generate task status, completion, resource utilization, risk and SLA reports; export CSV, Excel or PDF. Review open/completed/overdue/blocked/reopened counts, completion time, delay, lead/cycle time, tasks per user, completion rate and workload distribution.

- **Status: Partial.** Reports and CSV/Excel exports exist; PDF uses browser print. Completion timing is inferred from history and may be imprecise where history is incomplete. SLA reporting uses due dates, not a configurable SLA policy. Confirm definitions, report filters, cross-workspace scope and required PDF layout.

### Notifications, configuration and audit

**UC-13 — Receive notifications and escalations**  
**Actors:** Users, Notification worker, Administrator. **Requirements:** 7.  
Notify appropriate users when assigned or reassigned, status changes, comments are added, risk increases, or a task approaches/passes its due date. Deliver through configured in-app, email or Teams channels, with reminders and escalations.

- **Status: Partial.** Event/channel selection, reminders, escalations, in-app notifications and SMTP/Teams delivery support exist. The worker and external services must be configured and running. Notification templates and distribution groups were not identified. Live delivery and operational reliability need environment-specific verification.

**UC-14 — Configure lookups and workflow**  
**Actors:** Administrator; Manager where currently permitted. **Requirements:** 8.  
Maintain statuses, priorities, risk levels, categories and task types; configure allowed status transitions, completion requirements, closure approval and notification intervals/channels. Invalid configurations must be rejected.

- **Status: Partial.** Workspace configuration supports these core settings, with built-in statuses retained. Confirm whether managers should be able to configure them, and whether approvals, escalation and closure rules need a broader configurable rules engine.

**UC-15 — Inspect audit and activity history**  
**Actors:** Administrator, authorized reviewers. **Requirements:** 3.2, 3.3, 3.5, 11.  
Review task and administrative activity by actor, timestamp, action and previous/new values. Protect audit records from ordinary application modification or deletion and retain them according to policy.

- **Status: Partial.** Task history and workspace audit records exist; database triggers enforce append-only audit records for ordinary application operations. Database administrators remain within the trust boundary. Verify complete coverage, including authentication events, previous/new values, retention and behavior after task deletion.

### Integration and operations

**UC-16 — Integrate through APIs and external systems**  
**Actors:** External consumer, Administrator. **Requirements:** 13.  
Authenticate and create/update tasks, retrieve status and access reporting through REST APIs. Future integrations may connect Entra ID, Teams, Outlook, Jira, ServiceNow, Azure DevOps and Power BI.

- **Status: Partial.** Task and report APIs and Teams notification delivery exist. The named business-system integrations and Power BI embedding are not implemented. Agree API authentication, authorization, contracts, versioning and integration priorities.

**UC-17 — Operate, secure, back up and restore**  
**Actors:** Operations administrator. **Requirements:** 12, 14.  
Deploy a secure service, encrypt data in transit and sensitive data at rest, monitor availability and performance, back up daily with retention, and restore after failure.

- **Status: Partial / unverified.** PostgreSQL configuration and backup/restore utilities exist; daily scheduling, TLS termination, at-rest encryption, monitoring and availability are deployment responsibilities. Validate PostgreSQL migration and recovery, restore drills, and operational controls in the target environment.
- **Acceptance targets:** at least 99.5% availability; dashboard load under 3 seconds; task creation and search response under 2 seconds; 10,000+ tasks, 1,000+ active users and 100 concurrent users. Separately test the under-30-second human task-creation criterion. Define measurement conditions and provide evidence before sign-off.

### Future capabilities

**UC-18 — Plan and visualize work**  
**Actors:** All users, especially Managers. **Requirements:** 15 Phase 2.  
Use a Kanban board and Gantt-style view; use task templates, recurring tasks, broader approval workflows and mobile support.

- **Status: Partial / deferred.** A Kanban board and timeline exist. Confirm whether the timeline meets the intended Gantt requirements. Templates, recurring tasks, broader approval workflows and dedicated mobile support require separate scoping and verification.

**UC-19 — Assist planning with AI**  
**Actors:** Managers, task participants. **Requirements:** 15 Phase 3.  
Use AI-assisted prioritization, risk prediction, natural-language task creation, capacity forecasting and action recommendations.

- **Status: Deferred.** Define business value, data, oversight and acceptance criteria before implementation.

### Projects, departments and resource allocation

**UC-20 — Browse and find projects and departments**

**Actors:** Administrator, Manager. **Requirements:** 3.1, 9, 10.

Open Projects for the selected workspace. Switch between the Projects and Departments lists, search by name (and, for projects, department or program), and open an entry for editing. Project rows show department, program and risk level; department rows show the number of linked projects. Empty and no-match states are distinguished.

- **Status: Available** for the manager/administrator UI. The API permits workspace members to read the lists, while the management page is limited to managers and administrators. Data is scoped to the selected workspace.

**UC-21 — Create, edit and delete projects**

**Actors:** Administrator, Manager. **Requirements:** 3.1, 5, 9.

Create a project with a name and optional department, program and risk details. Open a listed project to edit it; save changes or cancel, with confirmation before discarding unsaved edits. Names must be unique within the workspace; a department and risk owner must belong to it, and risk values must use configured lookups. Confirm deletion; linked tasks retain the project name as legacy text, and project allocations are removed.

- **Status: Available** for project details and deletion. Changes are audited; linked task names are updated when a project is renamed. Project resources are managed separately after the project has been created (UC-23).

**UC-22 — Create, rename and delete departments**

**Actors:** Administrator, Manager. **Requirements:** 3.1, 9.

Create a department, open a listed department to rename it, or confirm deletion. Require a nonblank workspace-unique name. Deleting a department removes its links from projects and tasks without deleting those records. Reject unauthorized changes.

- **Status: Available.** Department changes are audited; the list and project choices reflect saved changes.

**UC-23 — Assign project resources and weekly allocations**

**Actors:** Administrator, Manager. **Requirements:** 4.1, 4.2, 5, 9.

Open a saved project and add existing workspace members as resources, with an allocation from 0 to 168 hours per week for each. Update or remove an allocation; project detail edits and resource changes save separately. The system rejects non-members and unauthorized writes, keeps one allocation per member and project, and records explicit allocation changes in the audit trail. Removing a member or project also removes associated allocations.

- **Status: Available** for current weekly allocations. Allocations have no effective dates or history-based capacity forecast and do not assign the member to tasks. Over-allocation is permitted and highlighted (UC-24).

**UC-24 — Compare project allocations with workspace capacity**

**Actors:** Administrator, Manager. **Requirements:** 4.2, 5.

Set a member's workspace weekly capacity in Capacity. In the project form and Capacity view, compare the sum of that member's project hours in the workspace with the weekly capacity. Warn when the sum exceeds capacity, including for a proposed project allocation, but allow it to be saved. Existing planned task effort and logged effort remain separately displayed.

- **Status: Available** for current workspace members and weekly hours. This is a current allocation comparison, not time-phased forecasting; it does not combine project allocations with task effort or change the task-utilization percentage.

### Employee time, financial planning and project context

**UC-25 — Manage employee time on the Capacity page**

**Actors:** Standard user, Manager, Administrator; Reader (view own entries only). **Requirements:** 4.1, 4.2, 9, 11.

Navigate directly to Capacity without opening a dialog. Log new time in the existing task form with a work date no later than today. Filter dated entries by date range; managers may additionally select an employee. Correct hours, work date and note, preserving before/after details in task and immutable audit history. Standard users can correct only their own entries; Readers cannot correct entries. Reject outsiders, invalid hours, future dates, reversed or overlong date ranges and unauthorized corrections.

- **Status: Available.** Lists use 100-entry pages and ranges of at most 366 days. Legacy logs use creation dates. Last-seven-day capacity actuals use work dates. Corrections do not change remaining effort: re-estimate separately in the task. New time logging retains automatic remaining-effort reduction.

**UC-26 — Manage effective-dated employee hourly costs**

**Actors:** Administrator, Manager. **Requirements:** 4, 9, 11.

View current prices in the always-visible Employee hourly prices table on Capacity. Select an employee's edit action, effective date and nonnegative NOK hourly cost with at most two decimal places. Save or update the rate for that date and inspect rate history. Cost each time entry using the employee rate effective on its work date. Backdated rate edits intentionally reprice historical costs; preserve an audit trail. Deny financial endpoints and controls to other roles and outsiders. Seeded current, historical and future prices stay within NOK 950–1,700.

- **Status: Available.** Rates are workspace-specific; prior rates remain after membership removal. No payroll, tax, multi-currency conversion or compensation integration is implied.

**UC-27 — Budget projects and inspect spending burndown**

**Actors:** Administrator, Manager. **Requirements:** 4, 6, 9.

Save a nonnegative lifetime project budget in NOK. See editable budgets, actual spending, forecast at completion, forecast headroom and budget status in the always-visible Project budgets and forecasts table on Projects and Capacity. Select project/workspace, calendar week/month/quarter and an anchor date for detailed burndown. View period spending, cumulative actual spending and daily remaining-budget burndown, with an accessible daily table. Persist and audit budget changes. Flag missing rates; never display incomplete totals as zero.

- **Status: Available.** Workspace budget is the sum only when every project is budgeted. Workspace spending also includes unlinked tasks. Budget remaining is cumulative, not reset at period boundaries. Spending excludes tax and overhead.

**UC-28 — Forecast spending at completion**

**Actors:** Administrator, Manager. **Requirements:** 4, 6.

For the current reporting period, add actual spending to the cost of remaining active task effort. Split remaining hours equally among non-Observer assignees at today's workspace cost rates; exclude finished/cancelled tasks and do not double count weekly allocations. Show an incomplete forecast when rates, assignments or remaining estimates are missing.

- **Status: Available** as an effort-based cost forecast, not an earned-value or scheduled cash-flow model. Past/future periods have no forecast; changes to remaining effort must be explicitly estimated on the task.

**UC-29 — Control Kanban tasks in project swimlanes**

**Actors:** All workspace members; editing subject to existing task permissions. **Requirements:** 3.2, 6, 10, 15.

Expand a project's swimlane to see its status columns, open tasks, search or filter to personal work, and page within each column. Include unlinked tasks in No project. Drag to another status within the same project or use the status menu; enforce workflow and permissions and show rejected moves without relocating the task. Reassign projects through the task editor, not cross-project dragging.

- **Status: Available.** Project lanes load cards only when expanded; No project starts expanded. Empty projects remain visible. Legacy text-only project names are unlinked and appear in No project.

## Requirements coverage map

| Specification section | Use cases | Review emphasis |
| --- | --- | --- |
| 1–2 Purpose and objectives | UC-01–29 | Confirm intended organizational scope and management outcomes. |
| 3.1 Task creation | UC-02–04, UC-20–22 | Mandatory fields, Draft rules, optional fields, project structure and creation speed. |
| 3.2 Task management | UC-05–06 | Status lifecycle, changes, attachments and history. |
| 3.3 Assignment | UC-04, UC-13 | Assignment roles, permissions, history and notifications. |
| 3.4 Dependencies | UC-06–07 | Semantics, invalid closure and conflicts. |
| 3.5 Follow-up | UC-05, UC-13, UC-15 | Action logs, progress reports, escalations and history. |
| 4 Progress and metrics | UC-05, UC-08, UC-11–12, UC-23–28 | Finish dates, dated effort, project allocation, cost rates, budgets and forecasts. |
| 5 Risk management | UC-08, UC-10–12, UC-21, UC-23–24 | Task/project risk and capacity indicators. |
| 6 Dashboard and reporting | UC-11–12, UC-27–29 | Audiences, project context, spending periods, standard reports and exports. |
| 7 Notifications | UC-13–14 | Events, channels, intervals, templates and distribution groups. |
| 8 Configuration | UC-06, UC-14 | Lookups, workflow, approvals and escalations. |
| 9 User management | UC-01–02, UC-04, UC-20–27 | Roles, employee time privacy, financial access and administration permissions. |
| 10 Search and filtering | UC-09, UC-20 | Required filters, full text and saved views. |
| 11 Audit and compliance | UC-15 | Event coverage, immutability and retention. |
| 12 Security | UC-01, UC-15–17 | Local access, RBAC, encryption; identity federation and MFA deferred. |
| 13 Integration | UC-13, UC-16 | APIs, Teams and future systems. |
| 14 Non-functional requirements | UC-03, UC-09, UC-17 | Quantified performance, scale, availability, backup and recovery. |
| 15 Future features | UC-18–19 | Existing board/timeline versus future scope. |
| 16 Suggested architecture | UC-16–17 | Assess hosting, identity, monitoring and reporting technology choices separately from business outcomes. |

## Automated test traceability

These are representative checks, not acceptance sign-off or a claim that every variation is covered. Run the suites described in [README.md](README.md#6-test). The API tests use an isolated SQLite database; browser tests use the isolated demo database.

| Use case | Automated evidence | Important remaining gaps |
| --- | --- | --- |
| UC-01 | API `test_registration_login_and_private_tasks`, `test_requires_authentication_for_task_data`; Playwright `auth.setup.js` | Federation and MFA deferred; deployment security not proven. |
| UC-02 | API `test_team_membership_assignment_and_reader_permissions`; Playwright `object-repository.spec.js` | Invitation workflow and agreed role policy remain open. |
| UC-03 | API `test_rejects_bad_dates_and_duplicate_email`, `test_team_membership_assignment_and_reader_permissions`; Playwright `task-lifecycle.spec.js` | Draft validation decisions and missing task fields are not covered. |
| UC-04 | API `test_team_membership_assignment_and_reader_permissions`, `test_risk_fields_and_in_app_notifications`; Playwright `task-lifecycle.spec.js` | Assignment-role policy and all recipient combinations need agreement. |
| UC-05 | API `test_task_metadata_comments_and_history_are_private`; Playwright `task-lifecycle.spec.js` | Attachments and separate escalation records are not implemented. |
| UC-06 | API `test_dependency_rules_cycles_and_status_transitions`, `test_manager_approval_required_to_close_task`, `test_closure_rejection_prevents_self_approval_and_allows_resubmission`, `test_admin_configuration_controls_lookups_and_workflow`; Playwright `board.spec.js` | Not every workflow transition or policy permutation is tested. |
| UC-07 | API `test_dependency_rules_cycles_and_status_transitions` | Additional scheduling semantics require agreement. |
| UC-08 | API `test_projects_effort_capacity_and_immutable_audit`, `test_capacity_effort_and_project_allocations_are_separate`; Playwright `task-lifecycle.spec.js` | Historical capacity and explicit actual finish dates remain open. |
| UC-09 | API `test_server_search_filters_and_user_saved_views`; Playwright `object-repository.spec.js` saved-view scenario | Not every filter and combination is covered in the UI. |
| UC-10 | API `test_risk_fields_and_in_app_notifications`, `test_projects_effort_capacity_and_immutable_audit` | Automated indicators versus formal risk records need agreement. |
| UC-11 | API `test_team_reports_include_metrics_workload_and_team_scoped_tasks`, `test_task_paging_scopes_summary_and_activity`; Playwright overview control check | Dashboard drill-downs, audiences and all metrics are not fully tested. |
| UC-12 | API `test_team_reports_include_metrics_workload_and_team_scoped_tasks`; frontend `reportExports.test.js`; Playwright report controls | Actual print/PDF output and all report definitions remain unverified. |
| UC-13 | API `test_risk_fields_and_in_app_notifications`, `test_scheduled_reminders_are_idempotent_and_queue_external_delivery` | Live SMTP/Teams delivery and operational reliability are not tested. |
| UC-14 | API `test_admin_configuration_controls_lookups_and_workflow`; Playwright configuration control check | Broader policy and configuration permutations remain open. |
| UC-15 | API `test_projects_effort_capacity_and_immutable_audit`, `test_task_metadata_comments_and_history_are_private` | Complete event coverage and retention are not established. |
| UC-16 | API task and report tests; frontend `api.test.js` | External business-system integrations and production authentication contracts remain unverified. |
| UC-17 | API `test_legacy_task_database_migrates_risk_fields`, `test_project_resource_migration_upgrades_existing_database` | No evidence here for performance targets, 100 concurrent users, TLS, backups, restore drills or PostgreSQL deployment. |
| UC-18 | Playwright `board.spec.js`; frontend `taskViewModel.test.js` timeline cases | Gantt acceptance, templates, recurrence and dedicated mobile support are not established. |
| UC-19 | None | Deferred; no AI feature is asserted by these tests. |
| UC-20 | Playwright `object-repository.spec.js` project list, empty/search and reader scenarios; API `test_project_structure_validation_and_deletion_preserves_tasks` | Cross-workspace UI switching is not explicitly tested. |
| UC-21–22 | API `test_project_structure_validation_and_deletion_preserves_tasks`, `test_project_and_department_management_permissions_and_duplicate_edit`; Playwright `object-repository.spec.js` | Not every risk field and role combination is exercised in the UI. |
| UC-23–24 | API `test_project_resource_allocations_and_workspace_membership`, `test_capacity_effort_and_project_allocations_are_separate`; frontend `projectViewModel.test.js`, `api.test.js`; Playwright project resource workflow | Time-phased allocations are not implemented; effort-based cost forecasting is separate (UC-28). |
| UC-25 | API `test_dated_costs_budgets_forecast_and_time_corrections`, `test_planning_permissions_validation_and_missing_data`, `test_time_cost_migration_upgrades_existing_database`; Playwright `capacity-planning.spec.js` | Concurrent corrections and payroll approval workflows are not covered. |
| UC-26–28 | API dated-cost, missing-data, period-boundary and demo-seed reconciliation tests; frontend `api.test.js`; Playwright dated rate, budget, correction, period-selection, financial privacy and seeded project forecast workflows | No PostgreSQL acceptance or measured load targets; forecast is not a time-phased cash-flow model. |
| UC-29 | API `test_board_project_filters_keep_unlinked_tasks_separate`; Playwright project swimlane isolation, status movement, paging and Reader tests | Large-project-count performance and cross-workspace switching still need measured acceptance. |

## Decisions for the next revision

The standard demo dataset includes historical/current/scheduled NOK rates, dated and backdated-entry time logs, all-project budgets and member allocations. Each workspace demonstrates healthy headroom, forecast overrun, actual overspend and near-limit projects. Seeded metric reconciliation verifies complete forecasts and cumulative burndown for week/month/quarter views; the browser smoke test checks real seeded project forecasts and resource lists. These are illustrative scenarios, not load-test or production financial evidence.

1. **Task rules:** Which fields are mandatory for Draft versus active tasks? Must an Owner and Responsible user always be assigned, and who may assign them?
2. **Access:** What can each workspace role and task assignment role do? Is management visibility limited to one workspace or shared across workspaces?
3. **Workflow:** What exact transition, dependency, reopening and approval rules apply? Are action logs and manual escalation separate records?
4. **Missing task data:** Are attachments, tags, parent/subtasks and explicit planned/actual finish dates required now?
5. **Capacity and risk:** How should effort be allocated over time, overload calculated, and automatic indicators related to formal risk records?
6. **Reporting:** What are the authoritative metric and SLA definitions, reporting periods, drill-downs and export requirements?
7. **Notifications and audit:** Who receives each event? Are templates, distribution groups, authentication logs, retention and deletion policies required for the next release?
8. **Operational readiness:** What deployment environment, security controls, recovery objectives and measurable performance-test conditions are required?
9. **Prioritization:** Which partial or missing use cases should be addressed first, and which remain deferred?

## Evidence and next step

This overview draws on the supplied specification and current repository, particularly [README.md](README.md), [task schemas](backend/app/schemas.py), [API and workflow logic](backend/app/main.py), [data models](backend/app/models.py), and the [frontend](frontend/src/App.jsx). Setup and test commands are in the README.

Review the decisions above with stakeholders, agree the desired behavior and priorities, then turn the selected gaps into specific acceptance criteria and implementation tasks. Reassess statuses using tests and operational evidence before claiming requirements are met.
