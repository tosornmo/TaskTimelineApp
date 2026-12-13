import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../src/api.js";

function browser(t, values = {}) {
  const saved = new Map(Object.entries(values));
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: (key) => saved.delete(key),
  };
  const window = new EventTarget();
  for (const [name, value] of Object.entries({ localStorage: storage, window })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  return { storage, window };
}

function jsonResponse(data, options = {}) {
  return new Response(JSON.stringify(data), {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
}

test("task page sends scoped filters and bearer token and reads the total count", async (t) => {
  browser(t, { "daymark-token": "test-token" });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    jsonResponse([{ id: 8 }], { headers: { "X-Total-Count": "41" } }));
  const result = await api.taskPage(4, {
    status: "Overdue", exact_status: true, q: "R&D + planning", offset: 0,
    empty: "", disabled: false, missing: undefined, none: null,
  });
  assert.deepEqual(result, { items: [{ id: 8 }], total: 41 });
  const [path, options] = fetch.mock.calls[0].arguments;
  const url = new URL(path, "http://localhost");
  assert.equal(url.pathname, "/api/tasks");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    team_id: "4", status: "Overdue", exact_status: "true", q: "R&D + planning", offset: "0",
  });
  assert.equal(options.headers.Authorization, "Bearer test-token");
});

test("task page uses the returned item count when the total header is absent", async (t) => {
  browser(t);
  t.mock.method(globalThis, "fetch", async () => jsonResponse([{ id: 1 }, { id: 2 }]));
  assert.deepEqual(await api.taskPage(1), { items: [{ id: 1 }, { id: 2 }], total: 2 });
});

test("login posts credentials without adding an authorization header", async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => jsonResponse({ access_token: "new-token" }));
  assert.deepEqual(await api.login({ email: "test@example.com", password: "example" }), { access_token: "new-token" });
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, "/api/auth/login");
  assert.equal(options.method, "POST");
  assert.equal(options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(options.body), { email: "test@example.com", password: "example" });
});

test("status updates send only the requested change and surface workflow errors", async (t) => {
  const { storage } = browser(t, { "daymark-token": "test-token" });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    jsonResponse({ detail: "Request closure approval before closing this task." }, { status: 409 }));
  await assert.rejects(api.updateTask(7, { status: "Closed" }), /Request closure approval/);
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, "/api/tasks/7");
  assert.equal(options.method, "PATCH");
  assert.deepEqual(JSON.parse(options.body), { status: "Closed" });
  assert.equal(storage.getItem("daymark-token"), "test-token");
});

test("unauthorized responses clear the session and notify the app", async (t) => {
  const { storage, window } = browser(t, { "daymark-token": "expired", "daymark-user": "{}" });
  let notifications = 0;
  window.addEventListener("daymark:unauthorized", () => { notifications += 1; });
  t.mock.method(globalThis, "fetch", async () => jsonResponse({ detail: "Session expired" }, { status: 401 }));
  await assert.rejects(api.me(), /Session expired/);
  assert.equal(storage.getItem("daymark-token"), null);
  assert.equal(storage.getItem("daymark-user"), null);
  assert.equal(notifications, 1);
});

test("non-JSON errors have a useful message and network errors propagate", async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("server error", { status: 500 }));
  await assert.rejects(api.teams(), /Something went wrong/);
  fetch.mock.mockImplementation(async () => { throw new Error("Network unavailable"); });
  await assert.rejects(api.teams(), /Network unavailable/);
});

test("deleting a task handles an empty 204 response", async (t) => {
  browser(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  assert.equal(await api.deleteTask(42), null);
  assert.equal(fetch.mock.calls[0].arguments[0], "/api/tasks/42");
  assert.equal(fetch.mock.calls[0].arguments[1].method, "DELETE");
});

test("UC-23: project resource requests are scoped and surface validation failures", async (t) => {
  browser(t, { "daymark-token": "test-token" });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    jsonResponse({ project_id: 7, user_id: 4, weekly_hours: 6.5 }));
  assert.deepEqual(await api.saveProjectResource(7, 4, { weekly_hours: 6.5 }), {
    project_id: 7, user_id: 4, weekly_hours: 6.5,
  });

  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, "/api/projects/7/resources/4");
  assert.equal(options.method, "PUT");
  assert.equal(options.headers.Authorization, "Bearer test-token");
  assert.deepEqual(JSON.parse(options.body), { weekly_hours: 6.5 });

  fetch.mock.mockImplementation(async () =>
    jsonResponse({ detail: "Choose a member of this workspace." }, { status: 422 }));
  await assert.rejects(api.saveProjectResource(7, 9, { weekly_hours: 1 }), /Choose a member of this workspace/);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  assert.equal(await api.deleteProjectResource(7, 4), null);
  assert.equal(fetch.mock.calls[2].arguments[0], "/api/projects/7/resources/4");
  assert.equal(fetch.mock.calls[2].arguments[1].method, "DELETE");
});

test("planning requests preserve dates, money precision, filters and correction errors", async (t) => {
  browser(t, { "daymark-token": "test-token" });
  const fetch = t.mock.method(globalThis, "fetch", async () => jsonResponse({ saved: true }));
  await api.saveCostRate(2, 8, { effective_from: "2026-03-01", hourly_cost: "1234.56" });
  await api.saveBudget(9, { amount: "99999.99" });
  await api.timeEntries(2, { from_date: "2026-03-01", to_date: "2026-03-31", employee_id: 8, offset: 100 });
  await api.spending(2, { anchor: "2026-03-15", period: "quarter", project_id: 9 });
  const calls = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(calls[0][0], "/api/teams/2/cost-rates/8");
  assert.equal(calls[0][1].method, "PUT");
  assert.deepEqual(JSON.parse(calls[0][1].body), { effective_from: "2026-03-01", hourly_cost: "1234.56" });
  assert.equal(calls[1][0], "/api/projects/9/budget");
  assert.deepEqual(JSON.parse(calls[1][1].body), { amount: "99999.99" });
  assert.equal(calls[2][0], "/api/teams/2/time-entries?from_date=2026-03-01&to_date=2026-03-31&employee_id=8&offset=100");
  assert.equal(calls[3][0], "/api/teams/2/spending?anchor=2026-03-15&period=quarter&project_id=9");
  fetch.mock.mockImplementation(async () => jsonResponse({ detail: [{ msg: "Work date cannot be in the future." }] }, { status: 422 }));
  await assert.rejects(api.correctTime(7, { hours: 2, work_date: "2099-01-01", note: "Correction" }), /Work date cannot be in the future/);
  const correction = fetch.mock.calls[4].arguments;
  assert.equal(correction[0], "/api/time-entries/7");
  assert.equal(correction[1].method, "PATCH");
  assert.deepEqual(JSON.parse(correction[1].body), { hours: 2, work_date: "2099-01-01", note: "Correction" });
});

test("every API helper calls its documented endpoint with the expected method and JSON body", async (t) => {
  browser(t, { "daymark-token": "test-token" });
  const fetch = t.mock.method(globalThis, "fetch", async () => jsonResponse({ ok: true }));
  const body = { name: "R&D" };
  const cases = [
    [() => api.register(body), "POST", "/api/auth/register", body],
    [() => api.me(), "GET", "/api/auth/me"],
    [() => api.teams(), "GET", "/api/teams"],
    [() => api.createTeam(body), "POST", "/api/teams", body],
    [() => api.teamMembers(3), "GET", "/api/teams/3/members"],
    [() => api.teamHistory(3), "GET", "/api/teams/3/history"],
    [() => api.departments(3), "GET", "/api/teams/3/departments"],
    [() => api.createDepartment(3, body), "POST", "/api/teams/3/departments", body],
    [() => api.renameDepartment(5, body), "PATCH", "/api/departments/5", body],
    [() => api.deleteDepartment(5), "DELETE", "/api/departments/5"],
    [() => api.projects(3), "GET", "/api/teams/3/projects"],
    [() => api.createProject(3, body), "POST", "/api/teams/3/projects", body],
    [() => api.updateProject(9, body), "PATCH", "/api/projects/9", body],
    [() => api.deleteProject(9), "DELETE", "/api/projects/9"],
    [() => api.teamCapacity(3), "GET", "/api/teams/3/capacity"],
    [() => api.updateMemberCapacity(3, 7, body), "PUT", "/api/teams/3/members/7/capacity", body],
    [() => api.teamAudit(3), "GET", "/api/teams/3/audit?limit=100"],
    [() => api.teamAudit(3, 25), "GET", "/api/teams/3/audit?limit=25"],
    [() => api.addTeamMember(3, body), "POST", "/api/teams/3/members", body],
    [() => api.updateTeamMember(3, 7, body), "PATCH", "/api/teams/3/members/7", body],
    [() => api.removeTeamMember(3, 7), "DELETE", "/api/teams/3/members/7"],
    [() => api.tasks(3, { status: "Open", q: "" }), "GET", "/api/tasks?team_id=3&status=Open"],
    [() => api.tasks(3), "GET", "/api/tasks?team_id=3"],
    [() => api.taskSummary(3, { assignee_id: 7 }), "GET", "/api/tasks/summary?team_id=3&assignee_id=7"],
    [() => api.task(11), "GET", "/api/tasks/11"],
    [() => api.teamActivity(3), "GET", "/api/teams/3/activity?limit=20"],
    [() => api.report("3 & 4"), "GET", "/api/reports?team_id=3%20%26%204"],
    [() => api.configuration(3), "GET", "/api/teams/3/configuration"],
    [() => api.updateConfiguration(3, body), "PUT", "/api/teams/3/configuration", body],
    [() => api.savedFilters(3), "GET", "/api/teams/3/saved-filters"],
    [() => api.createSavedFilter(3, body), "POST", "/api/teams/3/saved-filters", body],
    [() => api.deleteSavedFilter(3, 8), "DELETE", "/api/teams/3/saved-filters/8"],
    [() => api.notifications(3), "GET", "/api/notifications?team_id=3"],
    [() => api.notificationHealth(3), "GET", "/api/teams/3/notification-health"],
    [() => api.markNotificationRead(12), "PATCH", "/api/notifications/12/read"],
    [() => api.markAllNotificationsRead(3), "PATCH", "/api/notifications/read-all?team_id=3"],
    [() => api.createTask(3, body), "POST", "/api/tasks?team_id=3", body],
    [() => api.taskDependencies(11), "GET", "/api/tasks/11/dependencies"],
    [() => api.taskDependencyChain(11), "GET", "/api/tasks/11/dependency-chain"],
    [() => api.addTaskDependency(11, body), "POST", "/api/tasks/11/dependencies", body],
    [() => api.removeTaskDependency(11, 4), "DELETE", "/api/tasks/11/dependencies/4"],
    [() => api.taskHistory(11), "GET", "/api/tasks/11/history"],
    [() => api.taskEffort(11), "GET", "/api/tasks/11/effort"],
    [() => api.addTaskEffort(11, body), "POST", "/api/tasks/11/effort", body],
    [() => api.closureApprovals(11), "GET", "/api/tasks/11/closure-approvals"],
    [() => api.requestClosureApproval(11, body), "POST", "/api/tasks/11/closure-approvals", body],
    [() => api.decideClosureApproval(11, 2, body), "POST", "/api/tasks/11/closure-approvals/2", body],
    [() => api.addTaskComment(11, "Looks good"), "POST", "/api/tasks/11/comments", { comment: "Looks good" }],
  ];

  for (const [call, method, path, payload] of cases) {
    assert.deepEqual(await call(), { ok: true }, path);
    const [url, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, path);
    assert.equal(options.method ?? "GET", method, path);
    assert.equal(options.headers.Authorization, "Bearer test-token", path);
    assert.deepEqual(options.body === undefined ? undefined : JSON.parse(options.body), payload, path);
  }
  assert.equal(fetch.mock.callCount(), cases.length);
});
