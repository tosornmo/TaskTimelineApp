import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";

function localDate() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const money = (value) => value === null || value === undefined ? "Incomplete" : new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK" }).format(value);

function ProjectBudgetRow({ project, figures, onSave }) {
  const [amount, setAmount] = useState(figures.budget === null ? "" : String(figures.budget));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variance = figures.budget !== null && figures.forecast !== null ? figures.budget - figures.forecast : null;
  const status = figures.actual_to_date !== null && figures.budget !== null && figures.actual_to_date > figures.budget
    ? "Already overspent" : variance === null ? "Setup incomplete" : variance < 0 ? "Forecast over budget"
      : figures.budget > 0 && figures.forecast / figures.budget >= 0.95 ? "Near budget limit" : "Within budget";
  async function save(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSave(project.id, amount);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }
  return <tr>
    <th scope="row">{project.name}</th>
    <td><form className="project-budget-form" aria-label={`${project.name} budget`} onSubmit={save}>
      <input type="number" aria-label={`${project.name} budget NOK`} min="0" max="99999999999999.99" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} />
      <button className="button button-outline" disabled={busy}>Save</button>
      {error && <span className="form-error" role="alert">{error}</span>}
    </form></td>
    <td>{money(figures.actual_to_date)}</td>
    <td>{money(figures.forecast)}</td>
    <td className={variance !== null && variance < 0 ? "capacity-overloaded" : ""}>{money(variance)}</td>
    <td>{status}</td>
  </tr>;
}

export function ProjectFinancialOverview({ teamId, projects, revision = 0, onBudgetSaved }) {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const projectIds = projects.map((project) => project.id).join(",");
  useEffect(() => {
    let active = true;
    setReports(null);
    setError("");
    Promise.all(projects.map(async (project) => [project.id, await api.spending(teamId, { anchor: localDate(), project_id: project.id })]))
      .then((items) => { if (active) setReports(Object.fromEntries(items)); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [teamId, projectIds, revision, refresh]);

  async function save(projectId, amount) {
    await api.saveBudget(projectId, { amount });
    setRefresh((value) => value + 1);
    onBudgetSaved?.();
  }
  return <section className="planning-section project-financial-overview" aria-label="Project budgets and forecasts">
    <h2>Project budgets and forecasts</h2>
    <p>Lifetime amounts in NOK. Forecast includes actual spending plus the current cost of estimated remaining work. Headroom is budget minus forecast.</p>
    {error && <p className="form-error" role="alert">{error}<button type="button" className="button button-outline" onClick={() => setRefresh((value) => value + 1)}>Retry</button></p>}
    {!reports && !error && <p>Loading project forecasts...</p>}
    {reports && projects.every((project) => reports[project.id]) && (projects.length ? <div className="planning-table-scroll"><table>
      <thead><tr><th>Project</th><th>Budget NOK</th><th>Actual spending</th><th>Forecast at completion</th><th>Forecast headroom</th><th>Budget status</th></tr></thead>
      <tbody>{projects.map((project) => <ProjectBudgetRow key={`${project.id}:${reports[project.id].budget}`} project={project} figures={reports[project.id]} onSave={save} />)}</tbody>
    </table></div> : <p>Create a project to set a budget and track its forecast.</p>)}
  </section>;
}

function EmployeeHourlyPrices({ members, rates, onEdit }) {
  const today = localDate();
  return <section className="employee-hourly-prices" aria-label="Employee hourly prices">
    <h3>Employee hourly prices</h3>
    <p>Current workspace cost per hour in NOK. Scheduled future rates are listed in rate history and do not affect today's forecast.</p>
    <table><thead><tr><th>Employee / consultant</th><th>NOK per hour</th><th>Effective from</th><th>Actions</th></tr></thead>
      <tbody>{members.filter((member) => member.role !== "Reader").map((member) => {
        const current = rates.filter((rate) => rate.user_id === member.user_id && rate.effective_from <= today)
          .reduce((latest, rate) => !latest || rate.effective_from > latest.effective_from ? rate : latest, null);
        return <tr key={member.user_id}><th scope="row">{member.display_name}</th><td>{current ? money(current.hourly_cost) : "Not set"}</td><td>{current?.effective_from || "Not set"}</td>
          <td><button type="button" className="button button-outline" onClick={() => onEdit(member.user_id, current?.hourly_cost ?? "")}>Edit hourly price</button></td></tr>;
      })}</tbody>
    </table>
  </section>;
}

function TimeRow({ entry, canEdit, onSave }) {
  const [hours, setHours] = useState(String(entry.hours));
  const [date, setDate] = useState(entry.work_date);
  const [note, setNote] = useState(entry.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave(entry.id, { hours: Number(hours), work_date: date, note });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="time-entry-row" onSubmit={submit} aria-label={`${entry.employee}: ${entry.task}`}>
      <div><strong>{entry.employee}</strong><p>{entry.task}</p></div>
      <label>Work date<input type="date" value={date} max={localDate()} required disabled={!canEdit} onChange={(event) => setDate(event.target.value)} /></label>
      <label>Hours<input type="number" value={hours} min="0.01" max="24" step="any" required disabled={!canEdit} onChange={(event) => setHours(event.target.value)} /></label>
      <label>Note<input value={note} maxLength={500} disabled={!canEdit} onChange={(event) => setNote(event.target.value)} /></label>
      {canEdit && <button className="button button-outline" disabled={busy}>Save correction</button>}
      {error && <p className="form-error resource-error" role="alert">{error}</p>}
    </form>
  );
}

export function TimeManagement({ teamId, members, userId, role, onChanged }) {
  const [from, setFrom] = useState(() => `${localDate().slice(0, 7)}-01`);
  const [to, setTo] = useState(localDate);
  const [employee, setEmployee] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const manager = ["Administrator", "Manager"].includes(role);

  useEffect(() => {
    let active = true;
    setPage(null);
    setError("");
    api.timeEntries(teamId, { from_date: from, to_date: to, offset, ...(employee ? { employee_id: employee } : {}) })
      .then((result) => { if (active) setPage(result); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [teamId, from, to, employee, offset, revision]);

  async function save(id, payload) {
    await api.correctTime(id, payload);
    setRevision((value) => value + 1);
    onChanged();
  }

  return (
    <section className="planning-section" aria-label="Employee time management">
      <h2>Time entries</h2>
      <p>Log new time from a task. Corrections are recorded in activity and audit history and leave the remaining-effort estimate unchanged. Re-estimate work left in the task when needed.</p>
      <div className="planning-filters">
        <label>From<input type="date" value={from} required onChange={(event) => { setFrom(event.target.value); setOffset(0); }} /></label>
        <label>To<input type="date" value={to} required onChange={(event) => { setTo(event.target.value); setOffset(0); }} /></label>
        {manager && <label>Employee<select value={employee} onChange={(event) => { setEmployee(event.target.value); setOffset(0); }}><option value="">All employees</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select></label>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!page && !error && <p>Loading time entries...</p>}
      {page?.items.map((entry) => <TimeRow key={`${entry.id}:${entry.hours}:${entry.work_date}:${entry.note}`} entry={entry} canEdit={role !== "Reader" && (manager || entry.user_id === userId)} onSave={save} />)}
      {page?.total === 0 && <p>No time entries in this range.</p>}
      {page && <div className="planning-filters"><span>{page.total} entries</span><button className="button button-outline" disabled={offset === 0} onClick={() => setOffset((value) => value - 100)}>Previous entries</button><button className="button button-outline" disabled={offset + 100 >= page.total} onClick={() => setOffset((value) => value + 100)}>Next entries</button></div>}
    </section>
  );
}

function SpendingChart({ data }) {
  const points = data.series.filter((point) => point.remaining_budget !== null);
  if (!points.length) return <p>Set project budgets and rates for all logged time to display budget burndown.</p>;
  const values = points.map((point) => Number(point.remaining_budget));
  const min = Math.min(0, ...values);
  const max = Math.max(1, Number(data.budget || 0), ...values);
  const y = (value) => 150 - (value - min) / (max - min) * 125;
  const line = values.map((value, index) => `${45 + index / Math.max(1, values.length - 1) * 600},${y(value)}`).join(" ");
  return (
    <figure className="spending-chart">
      <figcaption>Remaining budget (NOK) — {data.start} to {data.end}</figcaption>
      <svg viewBox="0 0 680 190" role="img" aria-label="Budget burndown: remaining budget after actual spending">
        <line x1="45" x2="645" y1={y(0)} y2={y(0)} stroke="#b6beb7" />
        <polyline points={line} fill="none" stroke="#38734c" strokeWidth="3" />
        {values.length === 1 && <circle cx="45" cy={y(values[0])} r="4" fill="#38734c" />}
        <text x="45" y="18">{money(max)}</text><text x="45" y="180">{points[0].date}</text><text x="540" y="180">{points[points.length - 1].date}</text>
      </svg>
      <details><summary>Daily spending and remaining budget</summary><table><thead><tr><th>Date</th><th>Spending</th><th>Remaining budget</th></tr></thead><tbody>{data.series.map((point) => <tr key={point.date}><td>{point.date}</td><td>{money(point.spend)}</td><td>{money(point.remaining_budget)}</td></tr>)}</tbody></table></details>
    </figure>
  );
}

export function SpendingPlanning({ teamId, members, projects, revision }) {
  const [period, setPeriod] = useState("month");
  const [anchor, setAnchor] = useState(localDate);
  const [project, setProject] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const [busy, setBusy] = useState(false);
  const [employee, setEmployee] = useState("");
  const [effective, setEffective] = useState(localDate);
  const [rate, setRate] = useState("");
  const [budgetProject, setBudgetProject] = useState("");
  const [budget, setBudget] = useState("");
  const rateInput = useRef(null);

  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    api.spending(teamId, { period, anchor, ...(project ? { project_id: project } : {}) })
      .then((result) => { if (active) setData(result); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [teamId, period, anchor, project, saved, revision]);

  async function persist(event, action) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action();
      setSaved((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="planning-section" aria-label="Spending and forecasting">
      <h2>Costs, budgets and forecasting</h2>
      <p>All amounts are NOK, excluding tax and overhead. Each entry uses the rate effective on its work date. Backdated rate changes recalculate historical spending.</p>
      {data && <EmployeeHourlyPrices members={members} rates={data.rates} onEdit={(userId, hourlyCost) => { setEmployee(String(userId)); setEffective(localDate()); setRate(String(hourlyCost)); rateInput.current?.focus(); }} />}
      <form className="planning-filters" onSubmit={(event) => persist(event, () => api.saveCostRate(teamId, employee, { effective_from: effective, hourly_cost: rate }))}>
        <label>Employee cost rate<select required value={employee} onChange={(event) => setEmployee(event.target.value)}><option value="">Choose employee</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select></label>
        <label>Effective from<input type="date" required value={effective} onChange={(event) => setEffective(event.target.value)} /></label>
        <label>NOK per hour<input ref={rateInput} type="number" min="0" max="999999999999.99" step="0.01" required value={rate} onChange={(event) => setRate(event.target.value)} /></label>
        <button className="button button-outline" disabled={busy}>Save hourly cost</button>
      </form>
      <form className="planning-filters" onSubmit={(event) => persist(event, () => api.saveBudget(budgetProject, { amount: budget }))}>
        <label>Budget project<select required value={budgetProject} onChange={(event) => setBudgetProject(event.target.value)}><option value="">Choose project</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Budget NOK<input type="number" min="0" max="99999999999999.99" step="0.01" required value={budget} onChange={(event) => setBudget(event.target.value)} /></label>
        <button className="button button-outline" disabled={busy}>Save budget</button>
      </form>
      <div className="planning-filters">
        <label>Spending period<select value={period} onChange={(event) => setPeriod(event.target.value)}><option value="week">Weekly</option><option value="month">Monthly</option><option value="quarter">Quarterly</option></select></label>
        <label>Period date<input type="date" required value={anchor} onChange={(event) => setAnchor(event.target.value)} /></label>
        <label>Spending project<select value={project} onChange={(event) => setProject(event.target.value)}><option value="">Entire workspace</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p>Loading spending...</p>}
      {data && <>
        <div className="spending-totals"><p>Budget<strong>{money(data.budget)}</strong></p><p>Period spending<strong>{money(data.period_spend)}</strong></p><p>Actual through period<strong>{money(data.actual_to_date)}</strong></p><p>Forecast at completion<strong>{money(data.forecast)}</strong></p></div>
        {(data.missing_rate_entries > 0 || data.unestimated_tasks > 0) && <p role="status">{data.missing_rate_entries} time entries lack a dated rate; {data.unestimated_tasks} open tasks lack remaining effort or assigned employee rates. Incomplete figures are not treated as zero.</p>}
        <p>Forecast = actual cost plus remaining effort split equally across non-Observer task assignees at current rates. Available only for the current period. Allocations are not added again. Workspace budget requires budgets on every project; workspace costs also include unlinked tasks.</p>
        <SpendingChart data={data} />
        <details><summary>Saved employee rate history</summary><table><thead><tr><th>Employee</th><th>Effective from</th><th>NOK/hour</th></tr></thead><tbody>{data.rates.map((item) => <tr key={`${item.user_id}:${item.effective_from}`}><td>{members.find((member) => member.user_id === item.user_id)?.display_name || `Former member ${item.user_id}`}</td><td>{item.effective_from}</td><td>{money(item.hourly_cost)}</td></tr>)}</tbody></table></details>
        <details><summary>Saved project budgets</summary><ul>{data.budgets.map((item) => <li key={item.project_id}>{projects.find((value) => value.id === item.project_id)?.name}: {money(item.amount)}</li>)}</ul></details>
      </>}
      <ProjectFinancialOverview teamId={teamId} projects={projects} revision={saved + revision} onBudgetSaved={() => setSaved((value) => value + 1)} />
    </section>
  );
}
