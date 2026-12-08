const API_URL = "/api";

async function request(path, options = {}) {
  const { withTotal = false, ...fetchOptions } = options;
  options = fetchOptions;
  const token = localStorage.getItem("daymark-token");
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) {
      localStorage.removeItem("daymark-token");
      localStorage.removeItem("daymark-user");
      window.dispatchEvent(new Event("daymark:unauthorized"));
    }
    const detail = Array.isArray(body.detail) ? body.detail.map((error) => error.msg).join("; ") : body.detail;
    throw new Error(detail || "Something went wrong. Please try again.");
  }

  if (response.status === 204) return null;
  const data = await response.json();
  if (!withTotal) return data;
  const header = response.headers.get("X-Total-Count");
  return { items: data, total: header === null ? data.length : Number(header) };
}

function taskQuery(teamId, filters = {}) {
  const query = new URLSearchParams({ team_id: String(teamId) });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== "" && value !== null && value !== undefined && value !== false) {
      query.set(key, String(value));
    }
  }
  return query;
}

export const api = {
  register: (payload) =>
    request("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  login: (payload) =>
    request("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  me: () => request("/auth/me"),
  teams: () => request("/teams"),
  createTeam: (payload) =>
    request("/teams", { method: "POST", body: JSON.stringify(payload) }),
  teamMembers: (teamId) => request(`/teams/${teamId}/members`),
  teamHistory: (teamId) => request(`/teams/${teamId}/history`),
  departments: (teamId) => request(`/teams/${teamId}/departments`),
  createDepartment: (teamId, payload) =>
    request(`/teams/${teamId}/departments`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  renameDepartment: (departmentId, payload) =>
    request(`/departments/${departmentId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteDepartment: (departmentId) =>
    request(`/departments/${departmentId}`, { method: "DELETE" }),
  projects: (teamId) => request(`/teams/${teamId}/projects`),
  createProject: (teamId, payload) =>
    request(`/teams/${teamId}/projects`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateProject: (projectId, payload) =>
    request(`/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteProject: (projectId) =>
    request(`/projects/${projectId}`, { method: "DELETE" }),
  projectResources: (teamId) => request(`/teams/${teamId}/project-resources`),
  saveProjectResource: (projectId, userId, payload) =>
    request(`/projects/${projectId}/resources/${userId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteProjectResource: (projectId, userId) =>
    request(`/projects/${projectId}/resources/${userId}`, { method: "DELETE" }),
  teamCapacity: (teamId) => request(`/teams/${teamId}/capacity`),
  timeEntries: (teamId, filters) => request(`/teams/${teamId}/time-entries?${new URLSearchParams(filters)}`),
  correctTime: (entryId, payload) => request(`/time-entries/${entryId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  spending: (teamId, filters) => request(`/teams/${teamId}/spending?${new URLSearchParams(filters)}`),
  saveCostRate: (teamId, userId, payload) => request(`/teams/${teamId}/cost-rates/${userId}`, { method: "PUT", body: JSON.stringify(payload) }),
  saveBudget: (projectId, payload) => request(`/projects/${projectId}/budget`, { method: "PUT", body: JSON.stringify(payload) }),
  updateMemberCapacity: (teamId, userId, payload) =>
    request(`/teams/${teamId}/members/${userId}/capacity`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  teamAudit: (teamId, limit = 100) =>
    request(`/teams/${teamId}/audit?limit=${encodeURIComponent(limit)}`),
  addTeamMember: (teamId, payload) =>
    request(`/teams/${teamId}/members`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTeamMember: (teamId, userId, payload) =>
    request(`/teams/${teamId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  removeTeamMember: (teamId, userId) =>
    request(`/teams/${teamId}/members/${userId}`, { method: "DELETE" }),
  tasks: (teamId, filters = {}) => request(`/tasks?${taskQuery(teamId, filters)}`),
  taskPage: (teamId, filters = {}) =>
    request(`/tasks?${taskQuery(teamId, filters)}`, { withTotal: true }),
  taskSummary: (teamId, filters = {}) =>
    request(`/tasks/summary?${taskQuery(teamId, filters)}`),
  task: (taskId) => request(`/tasks/${taskId}`),
  teamActivity: (teamId, limit = 20) =>
    request(`/teams/${teamId}/activity?limit=${encodeURIComponent(limit)}`),
  report: (teamId) => request(`/reports?team_id=${encodeURIComponent(teamId)}`),
  configuration: (teamId) => request(`/teams/${teamId}/configuration`),
  updateConfiguration: (teamId, payload) =>
    request(`/teams/${teamId}/configuration`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  savedFilters: (teamId) => request(`/teams/${teamId}/saved-filters`),
  createSavedFilter: (teamId, payload) =>
    request(`/teams/${teamId}/saved-filters`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteSavedFilter: (teamId, filterId) =>
    request(`/teams/${teamId}/saved-filters/${filterId}`, { method: "DELETE" }),
  notifications: (teamId) => request(`/notifications?team_id=${encodeURIComponent(teamId)}`),
  notificationHealth: (teamId) =>
    request(`/teams/${teamId}/notification-health`),
  markNotificationRead: (notificationId) =>
    request(`/notifications/${notificationId}/read`, { method: "PATCH" }),
  markAllNotificationsRead: (teamId) =>
    request(`/notifications/read-all?team_id=${encodeURIComponent(teamId)}`, {
      method: "PATCH",
    }),
  createTask: (teamId, payload) =>
    request(`/tasks?team_id=${encodeURIComponent(teamId)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTask: (id, payload) =>
    request(`/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  taskDependencies: (id) => request(`/tasks/${id}/dependencies`),
  taskDependencyChain: (id) => request(`/tasks/${id}/dependency-chain`),
  addTaskDependency: (id, payload) =>
    request(`/tasks/${id}/dependencies`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  removeTaskDependency: (id, dependencyId) =>
    request(`/tasks/${id}/dependencies/${dependencyId}`, { method: "DELETE" }),
  taskHistory: (id) => request(`/tasks/${id}/history`),
  taskEffort: (id) => request(`/tasks/${id}/effort`),
  addTaskEffort: (id, payload) =>
    request(`/tasks/${id}/effort`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  closureApprovals: (id) => request(`/tasks/${id}/closure-approvals`),
  requestClosureApproval: (id, payload) =>
    request(`/tasks/${id}/closure-approvals`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  decideClosureApproval: (taskId, approvalId, payload) =>
    request(`/tasks/${taskId}/closure-approvals/${approvalId}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  addTaskComment: (id, comment) =>
    request(`/tasks/${id}/comments`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),
  deleteTask: (id) => request(`/tasks/${id}`, { method: "DELETE" }),
};
