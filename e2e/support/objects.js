// Locator names use a short type prefix followed by a descriptive camelCase name.
export function field(scope, labelText) {
  const escaped = labelText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope.locator("label")
    .filter({ hasText: new RegExp(`^\\s*${escaped}`) })
    .locator("input, select, textarea").first();
}

export function auth(page) {
  return {
    inpEmail: page.getByLabel("Email address"),
    inpPassword: page.getByLabel("Password"),
    inpName: page.getByLabel("Your name"),
    btnSignIn: page.locator(".auth-form").getByRole("button", { name: "Sign in" }),
    btnRegister: page.getByRole("button", { name: "Create an account" }),
    btnCreateAccount: page.getByRole("button", { name: "Create account", exact: true }),
    btnLoginMode: page.locator(".auth-switch").getByRole("button", { name: "Sign in" }),
    msgError: page.locator(".auth-form").getByRole("alert"),
  };
}

export function shell(page) {
  const nav = page.locator(".side-nav");
  return {
    selWorkspace: page.getByLabel("Select workspace"),
    btnWorkspace: page.getByRole("button", { name: "Manage workspace" }),
    lnkOverview: nav.getByRole("link", { name: "Overview" }),
    lnkTasks: nav.getByRole("link", { name: "Tasks" }),
    lnkBoard: nav.getByRole("link", { name: "Board" }),
    lnkTimeline: nav.getByRole("link", { name: "Timeline" }),
    lnkReports: nav.getByRole("link", { name: "Reports" }),
    btnProjects: nav.getByRole("link", { name: "Projects" }),
    lnkCapacity: nav.getByRole("link", { name: "Capacity" }),
    btnConfig: nav.getByRole("button", { name: "Configuration" }),
    btnAudit: nav.getByRole("button", { name: "Audit trail" }),
    btnSignOut: page.locator(".profile-button"),
    btnNewTask: page.getByRole("button", { name: "New task" }),
    btnNotifications: page.getByRole("button", { name: /^Notifications(?:, \d+ unread)?$/ }),
    msgError: page.locator(".app-error"),
  };
}

export function tasks(page) {
  const grpWhose = page.getByRole("group", { name: "Whose tasks" });
  const dlgFilters = page.getByRole("dialog", { name: "Task filters" });
  const tabScope = (name) => page.getByRole("tab", {
    name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
  });
  return {
    grpWhose,
    btnMine: grpWhose.getByRole("button", { name: "My tasks" }),
    btnEveryone: grpWhose.getByRole("button", { name: "Everyone" }),
    inpSearch: page.getByLabel("Search tasks", { exact: true }),
    btnFilters: page.getByRole("button", { name: /^Filters/ }),
    dlgFilters,
    filter: (label) => field(dlgFilters, label),
    btnFilterDone: dlgFilters.getByRole("button", { name: "Done" }),
    selSort: page.getByLabel("Sort tasks"),
    selSavedView: page.getByLabel("Saved views"),
    btnSaveView: page.getByRole("button", { name: "Save current view" }),
    inpViewName: page.getByLabel("Saved view name"),
    btnSave: page.getByRole("button", { name: "Save view", exact: true }),
    btnDeleteView: page.getByRole("button", { name: "Delete saved view" }),
    tabScope,
    sec: page.locator(".tasks-view"),
    txtScopeCount: (name) => tabScope(name).locator("span"),
    rowTask: (title) => page.locator("article.task-row").filter({
      has: page.locator("button.task-main").getByText(title, { exact: true }),
    }),
    txtEmpty: page.locator(".tasks-view .list-empty"),
    msgError: page.locator(".tasks-view").getByRole("alert"),
  };
}

export function taskRow(row, title) {
  return {
    row,
    btnOpen: row.locator("button.task-main"),
    btnDelete: row.getByRole("button", { name: `Delete ${title}`, exact: true }),
    btnComplete: row.getByRole("button", { name: `Complete ${title}`, exact: true }),
    btnReopen: row.getByRole("button", { name: `Reopen ${title}`, exact: true }),
    txtStatus: row.locator(".task-status"),
    txtPriority: row.locator(".priority-badge"),
  };
}

export function taskDialog(page, mode = "edit") {
  const dlg = page.getByRole("dialog", { name: mode === "new" ? "A new focus" : "Edit task" });
  const taskField = (label) => field(dlg, label);
  const secEffort = dlg.getByRole("region", { name: "Effort tracking" });
  const secActivity = dlg.getByRole("region", { name: "Task activity" });
  const secDependencies = dlg.getByRole("region", { name: "Task dependencies" });
  const secApproval = dlg.getByRole("region", { name: "Closure approval" });
  return {
    dlg,
    field: taskField,
    inpTitle: taskField("What are you working on?"),
    inpDetails: taskField("A few details"),
    inpStart: taskField("Start date"),
    inpDue: taskField("Due date"),
    selStatus: taskField("Status"),
    selPriority: taskField("Priority"),
    inpResponsible: taskField("Responsible person"),
    inpCategory: taskField("Category"),
    selProject: taskField("Project"),
    selDepartment: taskField("Department"),
    inpProgram: taskField("Program"),
    inpEstimate: taskField("Estimated effort (hours)"),
    inpRemaining: taskField("Remaining effort (hours)"),
    selType: taskField("Task type"),
    selRisk: taskField("Risk level"),
    selRiskCategory: taskField("Risk category"),
    selImpact: taskField("Impact"),
    selProbability: taskField("Probability"),
    selRiskOwner: taskField("Risk owner"),
    inpMitigation: taskField("Mitigation plan"),
    inpProgress: taskField("Progress"),
    chkAssignee: (name) => dlg.getByRole("checkbox", { name, exact: true }),
    selAssigneeRole: (name) => dlg.getByLabel(`${name} task role`),
    btnSave: dlg.getByRole("button", { name: mode === "new" ? "Add to my work" : "Save changes" }),
    btnCancel: dlg.getByRole("button", { name: "Cancel" }),
    btnClose: dlg.getByRole("button", { name: "Close dialog" }),
    msgError: dlg.getByRole("alert"),
    secEffort,
    inpHours: secEffort.getByLabel("Hours worked"),
    inpWorkNote: secEffort.getByLabel("Work note"),
    btnLogEffort: secEffort.getByRole("button", { name: "Log effort" }),
    rowEffort: secEffort.locator(".effort-entry"),
    secActivity,
    inpComment: secActivity.getByPlaceholder("Add a comment or update..."),
    btnComment: secActivity.getByRole("button", { name: "Comment" }),
    secDependencies,
    inpDependencySearch: secDependencies.getByLabel("Search tasks to link"),
    selDependencyTask: secDependencies.getByLabel("Task to link"),
    selRelationship: field(secDependencies, "Relationship"),
    btnAddDependency: secDependencies.getByRole("button", { name: "Add dependency" }),
    btnRemoveDependency: (title) => secDependencies.getByRole("button", { name: `Remove dependency on ${title}` }),
    secApproval,
    inpApprovalNote: secApproval.getByPlaceholder("Add a note for the approver (optional)"),
    btnRequestClosure: secApproval.getByRole("button", { name: "Request closure" }),
    rowApproval: secApproval.locator(".approval-entry"),
  };
}

export function overview(page) {
  const secSummary = page.getByRole("region", { name: "Task summary" });
  return {
    secSummary,
    card: (label) => secSummary.getByRole("button").filter({ has: page.locator(".stat-label").getByText(label, { exact: true }) }),
    sec: page.locator(".page-overview"),
  };
}

export function board(page) {
  const grpWhose = page.getByRole("group", { name: "Whose tasks" });
  return {
    grpWhose,
    btnMine: grpWhose.getByRole("button", { name: "My tasks" }),
    btnEveryone: grpWhose.getByRole("button", { name: "Everyone" }),
    inpSearch: page.getByLabel("Search board tasks"),
    secProject: (name) => page.getByRole("region", { name: `Project: ${name}`, exact: true }),
    secColumn: (status, project = "No project") => page.getByRole("region", { name: `Project: ${project}`, exact: true }).getByRole("region", { name: `${status} column`, exact: true }),
    txtColumnCount: (status, project = "No project") => page.getByRole("region", { name: `Project: ${project}`, exact: true }).getByRole("region", { name: `${status} column`, exact: true }).locator(".board-column-heading .group-count"),
    cardTask: (title) => page.locator(".board-card").filter({
      has: page.getByRole("button", { name: title, exact: true }),
    }),
    selStatus: (title) => page.getByLabel(`Move ${title} to status`, { exact: true }),
    msgError: page.locator(".board-view").getByRole("alert"),
    msgStatus: page.locator(".board-view").getByRole("status"),
  };
}

export function timeline(page) {
  const grpWhose = page.getByRole("group", { name: "Whose tasks" });
  const grpRange = page.getByRole("group", { name: "Timeline range" });
  return {
    grpWhose,
    btnMine: grpWhose.getByRole("button", { name: "My tasks" }),
    btnEveryone: grpWhose.getByRole("button", { name: "Everyone" }),
    grpRange,
    btnRange: (name) => grpRange.getByRole("button", { name, exact: true }),
    btnPrevious: page.getByRole("button", { name: "Previous period" }),
    btnToday: page.getByRole("button", { name: "Today" }),
    btnNext: page.getByRole("button", { name: "Next period" }),
    chkCompleted: page.getByLabel("Show completed"),
    btnProject: (name) => page.locator(".tl-group-label").filter({ hasText: name }),
  };
}

export function reports(page) {
  const sec = page.locator("#reports");
  return {
    sec,
    metric: (label) => sec.locator(".report-metric").filter({ has: page.getByText(label, { exact: true }) }),
    statusCount: (status) => sec.locator(".report-card").filter({ has: page.getByRole("heading", { name: "Tasks by status", exact: true }) })
      .locator(".report-bar-row").filter({ has: page.getByText(status, { exact: true }) }).locator("strong"),
    rowTask: (title) => sec.locator(".report-table tbody tr").filter({ has: page.getByRole("cell", { name: title, exact: true }) }),
    btnReport: (name) => sec.getByRole("navigation", { name: "Standard reports" }).getByRole("button", { name, exact: true }),
    btnExcel: sec.getByRole("button", { name: "Export Excel" }),
    btnCsv: sec.getByRole("button", { name: "Export CSV" }),
    btnPrint: sec.getByRole("button", { name: "Print / Save PDF" }),
    msgError: sec.getByRole("alert"),
  };
}

export function workspaceDialog(page, name) {
  const dlg = page.getByRole("dialog", { name, exact: true });
  return {
    dlg,
    txtMemberCount: dlg.locator(".team-members h3 span"),
    btnClose: dlg.getByRole("button", { name: "Close dialog" }),
    inpMember: field(dlg, "Add an existing account"),
    selRole: field(dlg, "Team role"),
    btnAddMember: dlg.getByRole("button", { name: "Add member" }),
    selMemberRole: (name) => dlg.getByLabel(`${name} team role`),
    btnRemoveMember: (name) => dlg.getByRole("button", { name: `Remove ${name}`, exact: true }),
    inpWorkspace: field(dlg, "Create another workspace"),
    btnCreate: dlg.getByRole("button", { name: "Create workspace" }),
    msgError: dlg.getByRole("alert"),
  };
}

export function projectsDialog(page) {
  const dlg = page.getByRole("dialog", { name: /^(Edit project|Create a project)$/ });
  const secResources = dlg.getByRole("region", { name: "Project resources" });
  return {
    dlg,
    btnClose: dlg.getByRole("button", { name: "Close project form" }),
    field: (label) => field(dlg.locator(".project-form"), label),
    btnCreate: dlg.getByRole("button", { name: "Create project" }),
    btnSave: dlg.getByRole("button", { name: "Save project" }),
    btnDelete: dlg.getByRole("button", { name: "Delete project" }),
    msgError: dlg.getByRole("alert"),
    secResources,
    selResourceMember: secResources.getByLabel("Workspace member"),
    inpResourceHours: secResources.getByLabel("Project hours/week", { exact: true }),
    btnAddResource: secResources.getByRole("button", { name: "Add resource" }),
    inpMemberHours: (name) => secResources.getByLabel(`${name} project hours per week`),
    rowResource: (name) => secResources.locator(".resource-row").filter({ has: page.getByText(name, { exact: true }) }),
  };
}

export function projectsPage(page) {
  return {
    tabProjects: page.getByRole("tab", { name: /^Projects/ }),
    tabDepartments: page.getByRole("tab", { name: /^Departments/ }),
    inpSearchProjects: page.getByLabel("Search projects"),
    inpSearchDepartments: page.getByLabel("Search departments"),
    btnNewProject: page.getByRole("button", { name: "New project" }),
    btnNewDepartment: page.getByRole("button", { name: "New department" }),
    row: (name) => page.locator(".structure-row").filter({ has: page.getByText(name, { exact: true }) }),
    txtEmpty: page.locator(".structure-list .list-empty"),
  };
}

export function departmentDialog(page, mode) {
  const dlg = page.getByRole("dialog", { name: mode === "new" ? "Create a department" : "Edit department" });
  return {
    dlg,
    inpName: dlg.getByLabel("Department name"),
    btnCreate: dlg.getByRole("button", { name: "Create department" }),
    btnSave: dlg.getByRole("button", { name: "Save department" }),
    btnDelete: dlg.getByRole("button", { name: "Delete department" }),
    msgError: dlg.getByRole("alert"),
  };
}

export function capacityPage(page) {
  const dlg = page.getByRole("region", { name: "Member capacity" });
  return {
    dlg,
    rowMember: (name) => dlg.locator(".capacity-row").filter({ has: page.getByText(name, { exact: true }) }),
    inpHours: (row) => row.getByLabel("Weekly hours"),
    btnSave: (row) => row.getByRole("button", { name: "Save", exact: true }),
    msgError: dlg.getByRole("alert"),
  };
}

export function configDialog(page) {
  const dlg = page.getByRole("dialog", { name: "Workspace configuration" });
  return {
    dlg,
    field: (label) => field(dlg, label),
    chk: (label) => dlg.getByRole("checkbox", { name: label }),
    btnSave: dlg.getByRole("button", { name: "Save configuration" }),
    btnCancel: dlg.getByRole("button", { name: "Cancel" }),
    btnClose: dlg.getByRole("button", { name: "Close configuration" }),
    msgError: dlg.getByRole("alert"),
  };
}

export function auditDialog(page) {
  const dlg = page.getByRole("dialog", { name: "Audit trail" });
  return {
    dlg,
    btnClose: dlg.getByRole("button", { name: "Close audit trail" }),
    rowEvent: dlg.locator(".audit-entry"),
  };
}

export function notifications(page) {
  const sec = page.getByRole("region", { name: "Notifications" });
  return {
    sec,
    btnMarkAll: sec.getByRole("button", { name: "Mark all read" }),
    btnNotification: (text) => sec.locator(".notification-item").filter({ hasText: text }),
    msgError: sec.getByRole("alert"),
  };
}
