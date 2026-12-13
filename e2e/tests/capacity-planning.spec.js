import { expect, test } from "../support/coverage.js";
import * as allure from "allure-js-commons";
import { isoDate, recordTransition, storedSession } from "../support/daymark.js";
import { shell } from "../support/objects.js";

test.beforeEach(async () => {
  await allure.epic("UI end-to-end");
  await allure.feature("Capacity, time and forecasting");
  await allure.layer("e2e");
});

test("seeded project views expose complete forecasts and contrasting budget scenarios", async ({ page, request }) => {
  const { token, teamId } = storedSession();
  const headers = { Authorization: `Bearer ${token}` };
  const projectsResponse = await request.get(`/api/teams/${teamId}/projects`, { headers });
  expect(projectsResponse.status()).toBe(200);
  const projects = await projectsResponse.json();
  await page.goto("/#capacity");
  const costs = page.getByRole("region", { name: "Spending and forecasting" });
  await expect(costs.getByRole("img", { name: /Budget burndown/ })).toBeVisible();
  await expect(costs.locator(".spending-totals")).not.toContainText("Incomplete");
  const prices = costs.getByRole("region", { name: "Employee hourly prices" });
  await expect(prices.getByRole("row", { name: /Ava Lindqvist/ })).toBeVisible();
  await expect(prices.getByText("Not set", { exact: true })).toHaveCount(0);
  const ratesResponse = await request.get(`/api/teams/${teamId}/spending?anchor=${isoDate(0)}`, { headers });
  expect(ratesResponse.status()).toBe(200);
  const financialData = await ratesResponse.json();
  for (const rate of financialData.rates) {
    expect(Number(rate.hourly_cost)).toBeGreaterThanOrEqual(950);
    expect(Number(rate.hourly_cost)).toBeLessThanOrEqual(1700);
  }
  for (const [name, overspent] of [["ERP Upgrade 2027", false], ["Customer Portal Refresh", true]]) {
    const project = projects.find((item) => item.name === name);
    expect(project).toBeTruthy();
    await recordTransition(`Read-only forecast: ${name}`, {
      read: async () => {
        const response = await request.get(`/api/teams/${teamId}/spending`, {
          headers, params: { anchor: isoDate(0), project_id: project.id },
        });
        expect(response.status()).toBe(200);
        const figures = await response.json();
        return { budget: figures.budget, actual: figures.actual_to_date, forecast: figures.forecast };
      },
      action: async () => {
        const responsePromise = page.waitForResponse((response) =>
          response.url().includes("/spending?") && new URL(response.url()).searchParams.get("project_id") === String(project.id));
        await costs.getByLabel("Spending project").selectOption(String(project.id));
        const response = await responsePromise;
        expect(response.status()).toBe(200);
        const figures = await response.json();
        expect(figures.missing_rate_entries).toBe(0);
        expect(figures.unestimated_tasks).toBe(0);
        expect(figures.actual_to_date).toBeGreaterThan(0);
        expect(figures.forecast).toBeGreaterThan(figures.actual_to_date);
        if (overspent) expect(figures.actual_to_date).toBeGreaterThan(figures.budget);
        else expect(figures.forecast).toBeLessThan(figures.budget);
        await expect(costs.locator(".spending-totals").getByText("Forecast at completion").locator("strong")).toHaveText(
          new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK" }).format(figures.forecast),
        );
        await expect(costs.getByRole("img", { name: /Budget burndown/ })).toBeVisible();
      },
      after: (before) => before,
    });
  }
  await shell(page).btnProjects.click();
  const forecastTable = page.getByRole("region", { name: "Project budgets and forecasts", exact: true });
  const portal = forecastTable.getByRole("row", { name: /Customer Portal Refresh/ });
  await expect(portal).toContainText("Already overspent");
  await expect(forecastTable.getByRole("row", { name: /ERP Upgrade 2027/ })).toContainText("Within budget");
  await expect(forecastTable.getByRole("row", { name: /Office Relocation Oslo/ })).toContainText("Forecast over budget");
  await expect(forecastTable.getByRole("row", { name: /Year-End Close/ })).toContainText("Near budget limit");
  const portalProject = projects.find((item) => item.name === "Customer Portal Refresh");
  await recordTransition("Project budget update", {
    read: async () => {
      const response = await request.get(`/api/teams/${teamId}/spending`, {
        headers, params: { anchor: isoDate(0), project_id: portalProject.id },
      });
      expect(response.status()).toBe(200);
      return (await response.json()).budget;
    },
    action: async () => {
      await portal.getByRole("spinbutton", { name: "Customer Portal Refresh budget NOK" }).fill("9999999");
      await portal.getByRole("button", { name: "Save", exact: true }).click();
    },
    after: 9999999,
  });
  await expect(portal).toContainText("Within budget");
  await page.reload();
  await expect(portal.getByRole("spinbutton", { name: "Customer Portal Refresh budget NOK" })).toHaveValue("9999999");
  await page.locator(".structure-row").filter({ has: page.getByText("Customer Portal Refresh", { exact: true }) }).click();
  const resources = page.getByRole("region", { name: "Project resources" });
  await expect(resources.locator(".resource-row").first()).toBeVisible();
});

async function setup(page, request) {
  const suffix = Date.now();
  const response = await request.post("/api/auth/register", {
    data: { email: `planning-${suffix}@daymark.example`, password: "a-strong-password", display_name: "Planning Admin" },
  });
  expect(response.status()).toBe(201);
  const session = await response.json();
  const headers = { Authorization: `Bearer ${session.access_token}` };
  const teams = await (await request.get("/api/teams", { headers })).json();
  const team = teams[0].id;
  const projectResponse = await request.post(`/api/teams/${team}/projects`, { headers, data: { name: "Budgeted delivery" } });
  expect(projectResponse.status()).toBe(201);
  const project = (await projectResponse.json()).id;
  const taskResponse = await request.post(`/api/tasks?team_id=${team}`, {
    headers, data: { title: "Costed delivery", start_date: isoDate(0), due_date: isoDate(3), project_id: project, remaining_effort_hours: 10 },
  });
  expect(taskResponse.status()).toBe(201);
  const task = (await taskResponse.json()).id;
  await page.addInitScript(({ session, team }) => {
    localStorage.setItem("daymark-token", session.access_token);
    localStorage.setItem("daymark-user", JSON.stringify(session.user));
    localStorage.setItem("daymark-team-id", String(team));
  }, { session, team });
  return { headers, team, project, task, session, suffix };
}

test("manage dated time, hourly costs, project budgets and spending on a persistent Capacity page", async ({ page, request }) => {
  const { headers, team, project, task, session } = await setup(page, request);
  await page.goto("/#capacity");
  await expect(page.getByRole("heading", { name: "Capacity", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const costs = page.getByRole("region", { name: "Spending and forecasting" });
  await costs.getByLabel("Employee cost rate").selectOption({ label: "Planning Admin" });
  const rateFor = (date) => async () => {
    const response = await request.get(`/api/teams/${team}/spending`, { headers, params: { anchor: isoDate(0) } });
    expect(response.status()).toBe(200);
    const rate = (await response.json()).rates.find((value) => value.user_id === session.user.id && value.effective_from === date);
    return rate ? rate.hourly_cost : null;
  };
  await recordTransition("Historical hourly rate", {
    read: rateFor(isoDate(-1)),
    before: null,
    action: async () => {
      await costs.getByLabel("Effective from").fill(isoDate(-1));
      await costs.getByLabel("NOK per hour").fill("100");
      await costs.getByRole("button", { name: "Save hourly cost" }).click();
    },
    after: 100,
  });
  await expect(costs.getByRole("button", { name: "Save hourly cost" })).toBeEnabled();
  await recordTransition("Current hourly rate", {
    read: rateFor(isoDate(0)),
    before: null,
    action: async () => {
      await costs.getByLabel("Effective from").fill(isoDate(0));
      await costs.getByLabel("NOK per hour").fill("200");
      await costs.getByRole("button", { name: "Save hourly cost" }).click();
    },
    after: 200,
  });
  await expect(costs.getByRole("button", { name: "Save hourly cost" })).toBeEnabled();
  await costs.getByLabel("Budget project").selectOption({ label: "Budgeted delivery" });
  await recordTransition("New project budget", {
    read: async () => {
      const response = await request.get(`/api/teams/${team}/spending`, {
        headers, params: { anchor: isoDate(0), project_id: project },
      });
      expect(response.status()).toBe(200);
      return (await response.json()).budget;
    },
    action: async () => {
      await costs.getByLabel("Budget NOK", { exact: true }).fill("2000");
      await costs.getByRole("button", { name: "Save budget" }).click();
    },
    after: 2000,
  });
  await expect(costs.locator(".spending-totals").getByText(/2.000/).first()).toBeVisible();

  await shell(page).lnkTasks.click();
  await page.locator(".task-main").filter({ hasText: "Costed delivery" }).click();
  const dialog = page.getByRole("dialog");
  await recordTransition("Log dated delivery time", {
    read: async () => {
      const response = await request.get(`/api/tasks/${task}`, { headers });
      expect(response.status()).toBe(200);
      const value = await response.json();
      return { logged: value.actual_effort_hours, remaining: value.remaining_effort_hours };
    },
    before: { logged: 0, remaining: 10 },
    action: async () => {
      await dialog.getByLabel("Work date").fill(isoDate(-1));
      await dialog.getByLabel("Hours worked").fill("2");
      await dialog.getByLabel("Work note").fill("Dated delivery");
      await dialog.getByRole("button", { name: "Log effort" }).click();
    },
    after: { logged: 2, remaining: 8 },
  });
  await expect(dialog.getByText("Dated delivery", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "Capacity", exact: true }).click();
  await costs.getByLabel("Spending project").selectOption({ label: "Budgeted delivery" });
  await expect(costs.getByRole("img", { name: /Budget burndown/ })).toBeVisible();
  await expect(costs.locator(".spending-totals")).toContainText(/1.800/);
  const time = page.getByRole("region", { name: "Employee time management" });
  await time.getByLabel("From", { exact: true }).fill(isoDate(-2));
  const entry = time.getByRole("form", { name: "Planning Admin: Costed delivery" });
  await expect(entry.getByLabel("Hours", { exact: true })).toHaveValue("2");
  await recordTransition("Correct dated time", {
    read: async () => {
      const response = await request.get(`/api/teams/${team}/time-entries`, {
        headers, params: { from_date: isoDate(-2), to_date: isoDate(0) },
      });
      expect(response.status()).toBe(200);
      const item = (await response.json()).items.find((value) => value.task === "Costed delivery");
      return { hours: item.hours, note: item.note };
    },
    before: { hours: 2, note: "Dated delivery" },
    action: async () => {
      await entry.getByLabel("Hours", { exact: true }).fill("3");
      await entry.getByLabel("Note", { exact: true }).fill("Corrected delivery");
      await entry.getByRole("button", { name: "Save correction" }).click();
    },
    after: { hours: 3, note: "Corrected delivery" },
  });
  await expect(costs.locator(".spending-totals")).toContainText(/1.900/);
  for (const period of ["week", "quarter", "month"]) {
    const report = page.waitForResponse((response) => response.url().includes("/spending?") && response.url().includes(`period=${period}`));
    await costs.getByLabel("Spending period").selectOption(period);
    expect((await report).status()).toBe(200);
    await expect(costs.getByRole("img", { name: /Budget burndown/ })).toBeVisible();
  }
  await page.reload();
  await time.getByLabel("From", { exact: true }).fill(isoDate(-2));
  await expect(entry.getByLabel("Hours", { exact: true })).toHaveValue("3");
  await expect(entry.getByLabel("Note", { exact: true })).toHaveValue("Corrected delivery");
});

test("employees manage only their own time and cannot see financial controls", async ({ page, request }) => {
  const { headers, team, task, suffix, session } = await setup(page, request);
  const email = `employee-${suffix}@daymark.example`;
  const response = await request.post("/api/auth/register", {
    data: { email, password: "a-strong-password", display_name: "Planning Employee" },
  });
  expect(response.status()).toBe(201);
  const employeeSession = await response.json();
  expect((await request.post(`/api/teams/${team}/members`, { headers, data: { email, role: "Standard User" } })).status()).toBe(201);
  expect((await request.patch(`/api/tasks/${task}`, { headers, data: { assignments: [
    { user_id: session.user.id, role: "Owner" }, { user_id: employeeSession.user.id, role: "Contributor" },
  ] } })).status()).toBe(200);
  expect((await request.post(`/api/tasks/${task}/effort`, { headers, data: { hours: 2, note: "Admin only" } })).status()).toBe(201);
  const employeeHeaders = { Authorization: `Bearer ${employeeSession.access_token}` };
  expect((await request.post(`/api/tasks/${task}/effort`, { headers: employeeHeaders, data: { hours: 1, note: "Employee time" } })).status()).toBe(201);
  await page.addInitScript(({ session, team }) => {
    localStorage.setItem("daymark-token", session.access_token);
    localStorage.setItem("daymark-user", JSON.stringify(session.user));
    localStorage.setItem("daymark-team-id", String(team));
  }, { session: employeeSession, team });
  await page.goto("/#capacity");
  const entry = page.getByRole("form", { name: "Planning Employee: Costed delivery" });
  await expect(entry).toBeVisible();
  await recordTransition("Employee financial access", {
    read: async () => ({
      apiStatus: (await request.get(`/api/teams/${team}/spending?anchor=${isoDate(0)}`, { headers: employeeHeaders })).status(),
      financialControls: await page.getByRole("region", { name: "Spending and forecasting" }).count(),
      memberCapacity: await page.getByRole("region", { name: "Member capacity" }).count(),
      adminTime: await page.getByRole("form", { name: "Planning Admin: Costed delivery" }).count(),
    }),
    before: { apiStatus: 403, financialControls: 0, memberCapacity: 0, adminTime: 0 },
    action: async () => {
      await expect(page.getByLabel("Employee", { exact: true })).toHaveCount(0);
      await page.reload();
      await expect(entry).toBeVisible();
    },
    after: { apiStatus: 403, financialControls: 0, memberCapacity: 0, adminTime: 0 },
  });
  const employeeHours = async () => {
    const result = await request.get(`/api/teams/${team}/time-entries`, {
      headers: employeeHeaders, params: { from_date: isoDate(-2), to_date: isoDate(0) },
    });
    expect(result.status()).toBe(200);
    const item = (await result.json()).items.find((value) => value.task_id === task);
    return item.hours;
  };
  await recordTransition("Employee time correction", {
    read: employeeHours,
    before: 1,
    action: async () => {
      await entry.getByLabel("Hours", { exact: true }).fill("1.5");
      await entry.getByRole("button", { name: "Save correction" }).click();
    },
    after: 1.5,
  });
  await page.reload();
  await expect(entry.getByLabel("Hours", { exact: true })).toHaveValue("1.5");
  await page.route("**/api/time-entries/*", (route) => route.fulfill({
    status: 403, contentType: "application/json", body: JSON.stringify({ detail: "You cannot correct this time entry." }),
  }));
  await recordTransition("Rejected employee time correction", {
    read: employeeHours,
    before: 1.5,
    action: async () => {
      await entry.getByLabel("Hours", { exact: true }).fill("2");
      await entry.getByRole("button", { name: "Save correction" }).click();
      await expect(entry.getByRole("alert")).toContainText("You cannot correct this time entry.");
    },
    after: 1.5,
  });
  await expect(entry.getByRole("alert")).toContainText("You cannot correct this time entry.");
  await page.reload();
  await expect(entry.getByLabel("Hours", { exact: true })).toHaveValue("1.5");
  expect((await request.get(`/api/teams/${team}/spending?anchor=${isoDate(0)}`, { headers: employeeHeaders })).status()).toBe(403);
});
