import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  AlertCircle,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock3,
  Command,
  Download,
  Link2,
  LayoutGrid,
  Columns3,
  ListFilter,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Plus,
  Printer,
  Search,
  Settings,
  Save,
  Sparkles,
  Target,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "./api.js";
import { allocatedHours, allocationExceeds, formatAllocation } from "./projectViewModel.js";
import { TimeManagement, SpendingPlanning, ProjectFinancialOverview } from "./CapacityPlanning.jsx";
import { createExcelWorkbookArchive } from "./reportExports.js";
import {
  CLOSED_STATUSES,
  TASK_SCOPES,
  TASK_SORTS,
  TIMELINE_RANGES,
  barPlacement,
  canEditTask as userCanEditTask,
  canMoveTask,
  daysBetween,
  dueBuckets,
  formatDay,
  groupByProject,
  initials,
  intersectRange,
  parseDate,
  relativeDue,
  shiftAnchor,
  taskOwner,
  timelineWindow,
  weekBoundaries,
} from "./taskViewModel.js";

const today = new Date();
const todayString = new Date(
  today.getTime() - today.getTimezoneOffset() * 60000,
)
  .toISOString()
  .slice(0, 10);
const dueSoonDate = new Date(today);
dueSoonDate.setDate(today.getDate() + 7);
const dueSoonString = new Date(
  dueSoonDate.getTime() - dueSoonDate.getTimezoneOffset() * 60000,
).toISOString().slice(0, 10);
const DEFAULT_CONFIGURATION = {
  lookups: {
    statuses: ["Draft", "Open", "Assigned", "In Progress", "Waiting", "Blocked", "On Hold", "Completed", "Closed", "Cancelled"],
    priorities: ["Low", "Medium", "High", "Critical"],
    risk_levels: ["Low", "Medium", "High", "Critical"],
    risk_categories: ["Schedule", "Resource", "Technical", "Financial", "Operational", "Dependency"],
    categories: [],
    task_types: ["Task", "Milestone", "Issue"],
  },
  status_transitions: {
    Draft: ["Open", "Cancelled"],
    Open: ["Assigned", "In Progress", "Waiting", "On Hold", "Completed", "Cancelled"],
    Assigned: ["In Progress", "Waiting", "On Hold", "Completed", "Cancelled"],
    "In Progress": ["Waiting", "Blocked", "On Hold", "Completed", "Cancelled"],
    Waiting: ["In Progress", "Blocked", "On Hold", "Completed", "Cancelled"],
    Blocked: ["In Progress", "Waiting", "On Hold", "Completed", "Cancelled"],
    "On Hold": ["Open", "Assigned", "In Progress", "Cancelled"],
    Completed: ["Closed"],
    Closed: [],
    Cancelled: [],
  },
  require_complete_progress: false,
  require_closure_approval: true,
  notifications: {
    enabled_events: ["task_assigned", "task_reassigned", "status_changed", "comment_added", "risk_increased", "task_due_soon", "task_overdue", "approval_requested", "approval_decided"],
    reminder_intervals_days: [7, 1],
    escalation_after_days: [3, 7],
    channels: ["in_app"],
  },
};

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("daymark-user") || "null");
  } catch {
    return null;
  }
}

function formatShortDate(value) {
  if (!value) return "No date";
  return new Date(`${value}T12:00:00`).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
  });
}

function getTaskStatus(task) {
  if (["Completed", "Closed", "Cancelled"].includes(task.status)) return task.status;
  if (task.due_date < todayString) return "Overdue";
  return task.status;
}

function getTaskRiskSummary(task) {
  const indicators = [];
  if (task.status === "Blocked") indicators.push("Blocked");
  if (getTaskStatus(task) === "Overdue") {
    indicators.push("Overdue");
  } else if (
    !["Completed", "Closed", "Cancelled"].includes(task.status)
    && task.due_date <= dueSoonString
  ) {
    indicators.push("Due soon");
  }
  if (task.risk_level) indicators.push(`Risk ${task.risk_level}`);
  return indicators.join(" · ");
}

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const session =
        mode === "login"
          ? await api.login({ email, password })
          : await api.register({ email, password, display_name: name });
      localStorage.setItem("daymark-token", session.access_token);
      localStorage.setItem("daymark-user", JSON.stringify(session.user));
      onAuthenticated(session.user);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-decoration decoration-one" />
      <div className="auth-decoration decoration-two" />
      <section className="auth-card">
        <a className="brand auth-brand" href="/" aria-label="Daymark home">
          <span className="brand-mark"><Command size={17} strokeWidth={2.5} /></span>
          <span>daymark</span>
        </a>
        <div className="auth-heading">
          <span className="eyebrow"><Sparkles size={13} /> YOUR WORK, IN VIEW</span>
          <h1>{mode === "login" ? "Welcome back." : "Make space for focus."}</h1>
          <p>
            {mode === "login"
              ? "Pick up right where you left off."
              : "A clearer view of everything you're working on."}
          </p>
        </div>
        <form className="auth-form" onSubmit={submit}>
          {mode === "register" && (
            <label>
              Your name
              <input
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Alex Morgan"
                required
                maxLength={100}
              />
            </label>
          )}
          <label>
            Email address
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              minLength={8}
              required
            />
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button-primary auth-submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : null}
            {mode === "login" ? "Sign in" : "Create account"}
            {!busy && <ArrowRight size={16} />}
          </button>
        </form>
        <p className="auth-switch">
          {mode === "login" ? "New around here?" : "Already have an account?"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError("");
            }}
          >
            {mode === "login" ? "Create an account" : "Sign in"}
          </button>
        </p>
        <div className="auth-footer"><span /> Start with a private workspace <span /></div>
      </section>
    </main>
  );
}

function TeamModal({ team, members, currentUserId, canManageMembers, onClose, onCreate, onAdd, onUpdateRole, onRemove }) {
  const [teamName, setTeamName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("Standard User");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    let active = true;
    api.teamHistory(team.id)
      .then((entries) => { if (active) setHistory(entries); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [team.id]);

  async function submitTeam(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onCreate(teamName);
      setTeamName("");
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitMember(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onAdd({ email, role });
      setEmail("");
      setHistory(await api.teamHistory(team.id));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member) {
    if (!window.confirm(`Remove ${member.display_name} from ${team.name}?`)) return;
    setError("");
    try {
      await onRemove(member.user_id);
      setHistory(await api.teamHistory(team.id));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function changeRole(memberId, nextRole) {
    setError("");
    try {
      await onUpdateRole(memberId, nextRole);
      setHistory(await api.teamHistory(team.id));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="task-modal team-modal" role="dialog" aria-modal="true" aria-labelledby="team-modal-title">
        <div className="modal-heading">
          <div><span className="eyebrow">WORKSPACE SETTINGS</span><h2 id="team-modal-title">{team.name}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        <section className="team-members">
          <h3><Users size={15} /> Members <span>{members.length}</span></h3>
          {members.map((member) => (
            <div className="team-member" key={member.user_id}>
              <span className="member-avatar">{member.display_name.slice(0, 1).toUpperCase()}</span>
              <span className="member-copy"><strong>{member.display_name}</strong><small>{member.email}</small></span>
              {canManageMembers && member.user_id !== currentUserId ? (
                <select className="member-role-select" value={member.role} onChange={(event) => changeRole(member.user_id, event.target.value)} aria-label={`${member.display_name} team role`}>
                  {["Administrator", "Manager", "Standard User", "Reader"].map((item) => <option key={item}>{item}</option>)}
                </select>
              ) : <span className="member-role">{member.role}</span>}
              {canManageMembers && member.user_id !== currentUserId && <button className="icon-button" onClick={() => removeMember(member)} aria-label={`Remove ${member.display_name}`}><Trash2 size={14} /></button>}
            </div>
          ))}
          {canManageMembers ? (
            <form className="member-add-form" onSubmit={submitMember}>
              <label>
                Add an existing account
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="teammate@example.com" required />
              </label>
              <div className="form-row">
                <label>
                  Team role
                  <select value={role} onChange={(event) => setRole(event.target.value)}>
                    {["Manager", "Standard User", "Reader", "Administrator"].map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <button className="button button-primary member-add-button" disabled={busy || !email.trim()}><Users size={14} /> Add member</button>
              </div>
              <p>They need to register before you can add them. This MVP does not send email invitations.</p>
            </form>
          ) : <p className="team-help">Only a team administrator can add or remove members.</p>}
        </section>
        <section className="team-history">
          <h3>Recent workspace activity</h3>
          {history.map((entry) => (
            <div className="team-history-row" key={entry.id}>
              <strong>{entry.actor}</strong>
              <span>{entry.action === "member_added" ? `added ${entry.details.email} as ${entry.details.role}` : entry.action === "member_removed" ? `removed ${entry.details.email}` : entry.action === "member_role_changed" ? `changed ${entry.details.email} from ${entry.details.before} to ${entry.details.after}` : "created this workspace"}</span>
              <time>{new Date(entry.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
            </div>
          ))}
          {history.length === 0 && <p className="team-help">No workspace activity yet.</p>}
        </section>
        <form className="create-team-form" onSubmit={submitTeam}>
          <label>
            Create another workspace
            <input value={teamName} onChange={(event) => setTeamName(event.target.value)} placeholder="e.g. Product team" maxLength={100} required />
          </label>
          <button className="button button-outline" disabled={busy || !teamName.trim()}>Create workspace</button>
        </form>
      </section>
    </div>
  );
}

function ProjectManagerModal({ project, departments, members, capacities, resources, configuration, onClose, onSaveProject, onDeleteProject, onSaveResource, onDeleteResource }) {
  const [projectForm, setProjectForm] = useState({
    name: project?.name || "",
    department_id: project?.department_id ? String(project.department_id) : "",
    program: project?.program || "",
    risk_level: project?.risk_level || "",
    risk_impact: project?.risk_impact || "",
    risk_probability: project?.risk_probability || "",
    mitigation_plan: project?.mitigation_plan || "",
    risk_owner_id: project?.risk_owner_id ? String(project.risk_owner_id) : "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const savedForm = useRef(projectForm);
  function close() {
    if (busy) return;
    if (JSON.stringify(projectForm) !== JSON.stringify(savedForm.current)
      && !window.confirm("Discard your unsaved project changes?")) return;
    onClose();
  }

  async function submitProject(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSaveProject(project?.id || null, {
        ...projectForm,
        department_id: projectForm.department_id ? Number(projectForm.department_id) : null,
        risk_owner_id: projectForm.risk_owner_id ? Number(projectForm.risk_owner_id) : null,
      });
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeProject() {
    if (!project || !window.confirm(`Delete project "${project.name}"? Tasks will retain the project name as legacy text.`)) return;
    setError("");
    setBusy(true);
    try {
      await onDeleteProject(project.id);
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section className="task-modal project-manager-modal" role="dialog" aria-modal="true" aria-labelledby="project-manager-title">
        <div className="modal-heading">
          <div><span className="eyebrow">WORKSPACE STRUCTURE</span><h2 id="project-manager-title">{project ? "Edit project" : "Create a project"}</h2></div>
          <button type="button" className="icon-button" onClick={close} aria-label="Close project form"><X size={18} /></button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        <section className="project-manager-section">
          <form className="project-form" onSubmit={submitProject}>
            <label>Project name<input value={projectForm.name} onChange={(event) => setProjectForm((current) => ({ ...current, name: event.target.value }))} maxLength={120} required /></label>
            <div className="form-row">
              <label>Department<select value={projectForm.department_id} onChange={(event) => setProjectForm((current) => ({ ...current, department_id: event.target.value }))}><option value="">None</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label>Program<input value={projectForm.program} onChange={(event) => setProjectForm((current) => ({ ...current, program: event.target.value }))} maxLength={120} /></label>
            </div>
            <div className="form-row">
              <label>Risk level<select value={projectForm.risk_level} onChange={(event) => setProjectForm((current) => ({ ...current, risk_level: event.target.value }))}><option value="">Not assessed</option>{configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}</select></label>
              <label>Impact<select value={projectForm.risk_impact} onChange={(event) => setProjectForm((current) => ({ ...current, risk_impact: event.target.value }))}><option value="">Not assessed</option>{configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}</select></label>
            </div>
            <div className="form-row">
              <label>Probability<select value={projectForm.risk_probability} onChange={(event) => setProjectForm((current) => ({ ...current, risk_probability: event.target.value }))}><option value="">Not assessed</option>{configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}</select></label>
              <label>Risk owner<select value={projectForm.risk_owner_id} onChange={(event) => setProjectForm((current) => ({ ...current, risk_owner_id: event.target.value }))}><option value="">Unassigned</option>{members.map((item) => <option key={item.user_id} value={item.user_id}>{item.display_name}</option>)}</select></label>
            </div>
            <label>Mitigation plan<textarea value={projectForm.mitigation_plan} onChange={(event) => setProjectForm((current) => ({ ...current, mitigation_plan: event.target.value }))} maxLength={1200} rows={2} /></label>
            <div className="modal-actions">
              {project && <button type="button" className="button button-quiet" disabled={busy} onClick={removeProject}>Delete project</button>}
              <button type="button" className="button button-outline" disabled={busy} onClick={close}>Cancel</button>
              <button className="button button-primary" disabled={busy}>{busy ? "Saving..." : project ? "Save project" : "Create project"}</button>
            </div>
          </form>
        </section>
        {project ? <ProjectResources project={project} members={members} capacities={capacities} resources={resources} onSave={onSaveResource} onDelete={onDeleteResource} /> : <p className="workflow-status">Save the project first, then open it to add resources.</p>}
      </section>
    </div>
  );
}

function ProjectResourceRow({ project, resource, member, capacity, resources, onSave, onDelete }) {
  const [hours, setHours] = useState(String(resource.weekly_hours));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const total = allocatedHours(resources, resource.user_id) - resource.weekly_hours + Number(hours || 0);
  const overloaded = capacity && allocationExceeds(total, capacity.weekly_capacity_hours, resources.length);

  async function save(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSave(project.id, resource.user_id, Number(hours));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Remove ${member.display_name} from "${project.name}"?`)) return;
    setError("");
    setBusy(true);
    try {
      await onDelete(project.id, resource.user_id);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="resource-row" onSubmit={save}>
      <div><strong>{member.display_name}</strong><span className={overloaded ? "capacity-overloaded" : ""}>{capacity ? `${formatAllocation(total)} / ${capacity.weekly_capacity_hours} h/week allocated in workspace${overloaded ? " · Over capacity" : ""}` : "Workspace capacity unavailable"}</span></div>
      <label>Project hours/week<input type="number" min="0" max="168" step="any" required value={hours} onChange={(event) => setHours(event.target.value)} aria-label={`${member.display_name} project hours per week`} /></label>
      <button className="button button-outline" disabled={busy}>Save</button>
      <button type="button" className="icon-button" disabled={busy} onClick={remove} aria-label={`Remove ${member.display_name} from project`}><Trash2 size={14} /></button>
      {error && <div className="form-error resource-error" role="alert">{error}</div>}
    </form>
  );
}

function ProjectResources({ project, members, capacities, resources, onSave, onDelete }) {
  const [memberId, setMemberId] = useState("");
  const [hours, setHours] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const projectResources = resources.filter((item) => item.project_id === project.id);
  const available = members.filter((member) => !projectResources.some((item) => item.user_id === member.user_id));
  const selectedCapacity = capacities.find((item) => String(item.user_id) === memberId);
  const proposedTotal = allocatedHours(resources, Number(memberId)) + Number(hours || 0);

  async function add(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSave(project.id, Number(memberId), Number(hours));
      setMemberId("");
      setHours("");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="project-manager-section" aria-label="Project resources">
      <h3>Project resources</h3>
      <p className="workflow-status">Allocate weekly hours to workspace members. Resource changes save separately from project details.</p>
      <p className="workflow-status">Project allocation: {formatAllocation(projectResources.reduce((sum, item) => sum + item.weekly_hours, 0))} h/week</p>
      {projectResources.map((resource) => {
        const member = members.find((item) => item.user_id === resource.user_id);
        return member && <ProjectResourceRow key={`${resource.user_id}:${resource.weekly_hours}`} project={project} resource={resource} member={member} capacity={capacities.find((item) => item.user_id === resource.user_id)} resources={resources} onSave={onSave} onDelete={onDelete} />;
      })}
      {projectResources.length === 0 && <p className="workflow-status">No resources assigned yet.</p>}
      {available.length > 0 && (
        <form className="resource-add" onSubmit={add}>
          <label>Workspace member<select value={memberId} required onChange={(event) => setMemberId(event.target.value)}><option value="">Select a member</option>{available.map((member) => <option value={member.user_id} key={member.user_id}>{member.display_name}</option>)}</select></label>
          <label>Project hours/week<input type="number" min="0" max="168" step="any" required value={hours} onChange={(event) => setHours(event.target.value)} /></label>
          <button className="button button-outline" disabled={busy}>Add resource</button>
          {selectedCapacity && memberId && hours !== "" && <span className={`resource-note ${allocationExceeds(proposedTotal, selectedCapacity.weekly_capacity_hours, resources.length + 1) ? "capacity-overloaded" : ""}`}>{formatAllocation(proposedTotal)} / {selectedCapacity.weekly_capacity_hours} h/week allocated in workspace{allocationExceeds(proposedTotal, selectedCapacity.weekly_capacity_hours, resources.length + 1) ? " · Over capacity" : ""}</span>}
        </form>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
    </section>
  );
}

function DepartmentModal({ department, onClose, onCreate, onRename, onDelete }) {
  const [name, setName] = useState(department?.name || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function close() {
    if (busy) return;
    if (name !== (department?.name || "") && !window.confirm("Discard your unsaved department changes?")) return;
    onClose();
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (department) await onRename(department.id, name);
      else await onCreate(name);
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete department "${department.name}"? Projects and tasks will remain without a department.`)) return;
    setError("");
    setBusy(true);
    try {
      await onDelete(department.id);
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section className="task-modal" role="dialog" aria-modal="true" aria-labelledby="department-title">
        <div className="modal-heading">
          <div><span className="eyebrow">WORKSPACE STRUCTURE</span><h2 id="department-title">{department ? "Edit department" : "Create a department"}</h2></div>
          <button type="button" className="icon-button" onClick={close} aria-label="Close department form"><X size={18} /></button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        <form className="task-form" onSubmit={submit}>
          <label>Department name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
          <div className="modal-actions">
            {department && <button type="button" className="button button-quiet" disabled={busy} onClick={remove}>Delete department</button>}
            <button type="button" className="button button-outline" disabled={busy} onClick={close}>Cancel</button>
            <button className="button button-primary" disabled={busy}>{busy ? "Saving..." : department ? "Save department" : "Create department"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ProjectsView({ teamId, projects, departments, members, capacities, resources, configuration, metadataError, onRefresh, onCreateDepartment, onRenameDepartment, onDeleteDepartment, onSaveProject, onDeleteProject, onSaveResource, onDeleteResource }) {
  const [section, setSection] = useState("projects");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState(null);
  const search = query.trim().toLowerCase();
  const items = section === "projects" ? projects : departments;
  const filtered = items.filter((item) =>
    [item.name, item.department, item.program].some((value) => value?.toLowerCase().includes(search)),
  );

  return (
    <section className="tasks-view">
      {metadataError && <div className="app-error" role="alert"><span>Workspace data may be out of date: {metadataError}</span><button type="button" onClick={onRefresh}>Retry</button></div>}
      <div className="tasks-toolbar">
        <label className="search-field tasks-search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${section}…`} aria-label={`Search ${section}`} /></label>
        <button type="button" className="button button-primary structure-create" onClick={() => setEditor({ type: section, item: null })}><Plus size={16} /> {section === "projects" ? "New project" : "New department"}</button>
      </div>
      <div className="scope-tabs" role="tablist" aria-label="Workspace structure">
        <button type="button" role="tab" aria-selected={section === "projects"} className={`scope-tab ${section === "projects" ? "active" : ""}`} onClick={() => { setSection("projects"); setQuery(""); }}>Projects <span>{projects.length}</span></button>
        <button type="button" role="tab" aria-selected={section === "departments"} className={`scope-tab ${section === "departments" ? "active" : ""}`} onClick={() => { setSection("departments"); setQuery(""); }}>Departments <span>{departments.length}</span></button>
      </div>
      <div className="structure-list">
        <div className="structure-header" aria-hidden="true">
          <span>Name</span><span>{section === "projects" ? "Department" : "Projects"}</span><span>{section === "projects" ? "Program" : ""}</span><span>{section === "projects" ? "Risk" : ""}</span>
        </div>
        {filtered.map((item) => (
          <button type="button" className="structure-row" key={item.id} onClick={() => setEditor({ type: section, item })}>
            <strong>{item.name}</strong>
            <span>{section === "projects" ? item.department || "No department" : `${projects.filter((project) => project.department_id === item.id).length} projects`}</span>
            <span>{section === "projects" ? item.program || "—" : ""}</span>
            <span>{section === "projects" ? item.risk_level || "Not assessed" : ""}</span>
          </button>
        ))}
        {filtered.length === 0 && <div className="list-empty"><strong>{search ? "Nothing matches just yet." : `No ${section} yet.`}</strong><span>{search ? "Try a different search." : `Use the button above to create ${section === "projects" ? "a project" : "a department"}.`}</span></div>}
      </div>
      {section === "projects" && <ProjectFinancialOverview teamId={teamId} projects={filtered} />}
      {editor?.type === "projects" && <ProjectManagerModal project={editor.item} departments={departments} members={members} capacities={capacities} resources={resources} configuration={configuration} onClose={() => setEditor(null)} onSaveProject={onSaveProject} onDeleteProject={onDeleteProject} onSaveResource={onSaveResource} onDeleteResource={onDeleteResource} />}
      {editor?.type === "departments" && <DepartmentModal department={editor.item} onClose={() => setEditor(null)} onCreate={onCreateDepartment} onRename={onRenameDepartment} onDelete={onDeleteDepartment} />}
    </section>
  );
}

function WorkspaceCapacity({ capacities, resources, onSave }) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(capacities.map((item) => [item.user_id, String(item.weekly_capacity_hours)])),
  );
  const [error, setError] = useState("");
  const [savingUser, setSavingUser] = useState(null);

  async function saveCapacity(userId) {
    setError("");
    setSavingUser(userId);
    try {
      await onSave(userId, Number(values[userId]));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingUser(null);
    }
  }

  return (
      <section className="planning-section" aria-labelledby="capacity-title">
        <h2 id="capacity-title">Member capacity</h2>
        <p className="workflow-status">Planned effort is divided across assigned members. Utilization over 100% indicates a capacity risk.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="capacity-list">
          {capacities.map((item) => {
            const allocated = allocatedHours(resources, item.user_id);
            const overloaded = allocationExceeds(allocated, item.weekly_capacity_hours, resources.length);
            return (
            <form className="capacity-row" key={item.user_id} onSubmit={(event) => { event.preventDefault(); saveCapacity(item.user_id); }}>
              <div><strong>{item.display_name}</strong><span>{item.remaining_effort_hours} h planned · {item.actual_effort_hours} h logged this week</span><span className={overloaded ? "capacity-overloaded" : ""}>{formatAllocation(allocated)} / {item.weekly_capacity_hours} h/week allocated to projects{overloaded ? " · Over capacity" : ""}</span></div>
              <label>Weekly hours<input type="number" min="0.25" max="168" step="0.25" value={values[item.user_id] ?? item.weekly_capacity_hours} onChange={(event) => setValues((current) => ({ ...current, [item.user_id]: event.target.value }))} /></label>
              <strong className={item.capacity_utilization_percent > 100 ? "capacity-overloaded" : ""}>{item.capacity_utilization_percent}%</strong>
              <button className="button button-outline" disabled={savingUser === item.user_id}>{savingUser === item.user_id ? "Saving..." : "Save"}</button>
            </form>
            );
          })}
        </div>
      </section>
  );
}

function AuditModal({ entries, onClose }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="task-modal audit-modal" role="dialog" aria-modal="true" aria-labelledby="audit-title">
        <div className="modal-heading">
          <div><span className="eyebrow">ADMINISTRATOR CONTROLS</span><h2 id="audit-title">Audit trail</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close audit trail"><X size={18} /></button>
        </div>
        <p className="workflow-status">Events are append-only in the database. Authentication attempts and workspace changes are recorded.</p>
        <div className="audit-list">
          {entries.map((entry) => (
            <article className="audit-entry" key={entry.id}>
              <div><strong>{entry.event_type.replaceAll("_", " ")} · {entry.entity_type} {entry.entity_id ?? ""}</strong><span>{entry.actor || "System"}{entry.remote_address ? ` · ${entry.remote_address}` : ""}</span><time>{new Date(entry.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time></div>
              <pre>{JSON.stringify(entry.details, null, 2)}</pre>
            </article>
          ))}
          {entries.length === 0 && <p className="history-empty">No audit events have been recorded.</p>}
        </div>
      </section>
    </div>
  );
}

function TaskModal({ task, members, projects, departments, user, configuration, canAssign, canApprove, canEdit, onClose, onSave, onActivity }) {
  const [title, setTitle] = useState(task?.title || "");
  const [description, setDescription] = useState(task?.description || "");
  const [startDate, setStartDate] = useState(task?.start_date || todayString);
  const [dueDate, setDueDate] = useState(task?.due_date || "");
  const [status, setStatus] = useState(task?.status || "Open");
  const [priority, setPriority] = useState(task?.priority || "Medium");
  const [responsiblePerson, setResponsiblePerson] = useState(task?.responsible_person || "");
  const [category, setCategory] = useState(task?.category || "");
  const [project, setProject] = useState(task?.project || "");
  const [projectId, setProjectId] = useState(task?.project_id ? String(task.project_id) : "");
  const [departmentId, setDepartmentId] = useState(task?.department_id ? String(task.department_id) : "");
  const [taskType, setTaskType] = useState(task?.task_type || "Task");
  const [riskLevel, setRiskLevel] = useState(task?.risk_level || "");
  const [riskCategory, setRiskCategory] = useState(task?.risk_category || "");
  const [riskImpact, setRiskImpact] = useState(task?.risk_impact || "");
  const [riskProbability, setRiskProbability] = useState(task?.risk_probability || "");
  const [mitigationPlan, setMitigationPlan] = useState(task?.mitigation_plan || "");
  const [riskOwnerId, setRiskOwnerId] = useState(task?.risk_owner_id || "");
  const [progress, setProgress] = useState(task?.progress_percent ?? 0);
  const [estimatedEffort, setEstimatedEffort] = useState(task?.estimated_effort_hours ?? "");
  const [remainingEffort, setRemainingEffort] = useState(task?.remaining_effort_hours ?? "");
  const [assignments, setAssignments] = useState(
    task?.assignments?.map(({ user_id, role }) => ({ user_id, role })) || [
      { user_id: user.id, role: "Owner" },
    ],
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);
  const [dependencies, setDependencies] = useState([]);
  const [dependencyChain, setDependencyChain] = useState({ prerequisites: [], downstream: [] });
  const [dependencyTaskId, setDependencyTaskId] = useState("");
  const [dependencyType, setDependencyType] = useState("Finish-to-Start");
  const [dependencyBusy, setDependencyBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [effortEntries, setEffortEntries] = useState([]);
  const [effortHours, setEffortHours] = useState("");
  const [effortNote, setEffortNote] = useState("");
  const [effortDate, setEffortDate] = useState(todayString);
  const [closureApprovals, setClosureApprovals] = useState([]);
  const [approvalNote, setApprovalNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [workflowBusy, setWorkflowBusy] = useState(false);

  useEffect(() => {
    if (!task?.id) return undefined;
    let active = true;
    Promise.all([
      api.taskHistory(task.id),
      api.taskDependencies(task.id),
      api.taskDependencyChain(task.id),
      api.taskEffort(task.id),
      api.closureApprovals(task.id),
    ])
      .then(([entries, taskDependencies, chain, effort, approvals]) => {
        if (active) {
          setHistory(entries);
          setDependencies(taskDependencies);
          setDependencyChain(chain);
          setEffortEntries(effort);
          setClosureApprovals(approvals);
        }
      })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [task?.id]);

  // Logging effort reduces remaining effort on the server; keep the form in sync so saving doesn't overwrite it.
  useEffect(() => {
    setRemainingEffort(task?.remaining_effort_hours ?? "");
  }, [task?.remaining_effort_hours]);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSave({
        title,
        description,
        start_date: startDate,
        due_date: dueDate,
        status,
        priority,
        responsible_person: responsiblePerson,
        category,
        project,
        project_id: projectId ? Number(projectId) : null,
        department_id: departmentId ? Number(departmentId) : null,
        task_type: taskType,
        risk_level: riskLevel || null,
        risk_category: riskCategory || null,
        risk_impact: riskImpact || null,
        risk_probability: riskProbability || null,
        mitigation_plan: mitigationPlan,
        risk_owner_id: riskOwnerId ? Number(riskOwnerId) : null,
        progress_percent: Number(progress),
        estimated_effort_hours: estimatedEffort === "" ? null : Number(estimatedEffort),
        remaining_effort_hours: remainingEffort === "" ? null : Number(remainingEffort),
        ...(canAssign ? { assignments } : {}),
      });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(event) {
    event.preventDefault();
    if (!task?.id) return;
    setError("");
    setCommentBusy(true);
    try {
      const entry = await api.addTaskComment(task.id, comment);
      setHistory((entries) => [entry, ...entries]);
      setComment("");
      onActivity?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setCommentBusy(false);
    }
  }

  async function submitDependency(event) {
    event.preventDefault();
    if (!task?.id || !dependencyTaskId) return;
    setError("");
    setDependencyBusy(true);
    try {
      const dependency = await api.addTaskDependency(task.id, {
        depends_on_task_id: Number(dependencyTaskId),
        dependency_type: dependencyType,
      });
      setDependencies((current) => [...current, dependency]);
      setDependencyChain(await api.taskDependencyChain(task.id));
      setHistory(await api.taskHistory(task.id));
      setDependencyTaskId("");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDependencyBusy(false);
    }
  }

  async function removeDependency(dependencyId) {
    setError("");
    try {
      await api.removeTaskDependency(task.id, dependencyId);
      setDependencies((current) => current.filter((dependency) => dependency.id !== dependencyId));
      setDependencyChain(await api.taskDependencyChain(task.id));
      setHistory(await api.taskHistory(task.id));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function submitEffort(event) {
    event.preventDefault();
    if (!task?.id || !effortHours) return;
    setError("");
    setWorkflowBusy(true);
    try {
      const entry = await api.addTaskEffort(task.id, {
        hours: Number(effortHours),
        note: effortNote,
        work_date: effortDate,
      });
      setEffortEntries((current) => [entry, ...current]);
      setEffortHours("");
      setEffortNote("");
      await onActivity?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkflowBusy(false);
    }
  }

  async function requestClosureApproval(event) {
    event.preventDefault();
    setError("");
    setWorkflowBusy(true);
    try {
      await api.requestClosureApproval(task.id, { request_note: approvalNote });
      setClosureApprovals(await api.closureApprovals(task.id));
      setApprovalNote("");
      await onActivity?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkflowBusy(false);
    }
  }

  async function decideApproval(approvalId, approved) {
    setError("");
    setWorkflowBusy(true);
    try {
      await api.decideClosureApproval(task.id, approvalId, {
        approved,
        decision_note: decisionNote,
      });
      await onActivity?.();
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkflowBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="task-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <div>
            <span className="eyebrow">YOUR WORKSPACE</span>
            <h2 id="modal-title">{task ? "Edit task" : "A new focus"}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        </div>
        <form className="task-form" onSubmit={submit}>
          <fieldset disabled={!canEdit} className="task-edit-fields">
          <label>
            What are you working on?
            <input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Refresh the product landing page"
              maxLength={140}
              required
            />
          </label>
          <label>
            A few details <span className="optional">OPTIONAL</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Add a little context or your next step..."
              rows={3}
              maxLength={1200}
            />
          </label>
          <div className="form-row">
            <label>
              <span className="label-icon"><CalendarDays size={14} /> Start date</span>
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
            </label>
            <label>
              <span className="label-icon"><Target size={14} /> Due date</span>
              <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} required />
            </label>
          </div>
          <label>
            Status
            <div className="select-wrap">
              <select value={status} onChange={(event) => setStatus(event.target.value)}>
                {(task?.allowed_statuses || configuration.lookups.statuses).map((item) => <option key={item}>{item}</option>)}
              </select>
              <ChevronDown size={15} />
            </div>
          </label>
          <div className="form-row">
            <label>
              Priority
              <div className="select-wrap">
                <select value={priority} onChange={(event) => setPriority(event.target.value)}>
                  {configuration.lookups.priorities.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
            <label>
              Responsible person <span className="optional">OPTIONAL</span>
              <input value={responsiblePerson} onChange={(event) => setResponsiblePerson(event.target.value)} maxLength={100} placeholder="Name" />
            </label>
          </div>
          <div className="form-row">
            <label>
              Category <span className="optional">OPTIONAL</span>
              <input list="task-category-options" value={category} onChange={(event) => setCategory(event.target.value)} maxLength={80} placeholder="e.g. Operations" />
              <datalist id="task-category-options">{configuration.lookups.categories.map((item) => <option key={item} value={item} />)}</datalist>
            </label>
            <label>
              Project <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select
                  value={projectId}
                  onChange={(event) => {
                    const selectedId = event.target.value;
                    setProjectId(selectedId);
                    const selectedProject = projects.find((item) => String(item.id) === selectedId);
                    setProject(selectedProject?.name || "");
                    setDepartmentId(selectedProject?.department_id ? String(selectedProject.department_id) : "");
                  }}
                >
                  <option value="">No linked project</option>
                  {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
              {!projectId && <input value={project} onChange={(event) => setProject(event.target.value)} maxLength={120} placeholder="Or enter a project name" />}
            </label>
          </div>
          <div className="form-row">
            <label>
              Department <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
                  <option value="">Unassigned</option>
                  {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
            <label>
              Program <span className="optional">FROM PROJECT</span>
              <input value={projects.find((item) => String(item.id) === projectId)?.program || ""} readOnly placeholder="Select a project" />
            </label>
          </div>
          <div className="form-row">
            <label>Estimated effort (hours)<input type="number" min="0" max="100000" step="0.25" value={estimatedEffort} onChange={(event) => setEstimatedEffort(event.target.value)} /></label>
            <label>Remaining effort (hours)<input type="number" min="0" max="100000" step="0.25" value={remainingEffort} onChange={(event) => setRemainingEffort(event.target.value)} /></label>
          </div>
          <div className="form-row">
            <label>
              Task type
              <div className="select-wrap">
                <select value={taskType} onChange={(event) => setTaskType(event.target.value)}>
                  {configuration.lookups.task_types.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
            <label>
              Risk level <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={riskLevel} onChange={(event) => setRiskLevel(event.target.value)}>
                  <option value="">Not assessed</option>
                  {configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
          </div>
          <div className="form-row">
            <label>
              Risk category <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={riskCategory} onChange={(event) => setRiskCategory(event.target.value)}>
                  <option value="">Not categorized</option>
                  {configuration.lookups.risk_categories.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
            <label>
              Impact <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={riskImpact} onChange={(event) => setRiskImpact(event.target.value)}>
                  <option value="">Not assessed</option>
                  {configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
          </div>
          <div className="form-row">
            <label>
              Probability <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={riskProbability} onChange={(event) => setRiskProbability(event.target.value)}>
                  <option value="">Not assessed</option>
                  {configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
            <label>
              Risk owner <span className="optional">OPTIONAL</span>
              <div className="select-wrap">
                <select value={riskOwnerId} onChange={(event) => setRiskOwnerId(event.target.value)}>
                  <option value="">Unassigned</option>
                  {members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
          </div>
          <label>
            Mitigation plan <span className="optional">OPTIONAL</span>
            <textarea value={mitigationPlan} onChange={(event) => setMitigationPlan(event.target.value)} maxLength={1200} rows={2} placeholder="Describe the planned response..." />
          </label>
          <div className="form-row">
            <label>
              Progress <span className="optional">{progress}%</span>
              <input type="number" min="0" max="100" value={progress} onChange={(event) => setProgress(event.target.value)} />
            </label>
          </div>
          {canAssign ? (
            <section className="assignment-editor">
              <h3><Users size={14} /> Assign team members</h3>
              {members.map((member) => {
                const assignment = assignments.find((item) => item.user_id === member.user_id);
                return (
                  <div className="assignment-row" key={member.user_id}>
                    <label className="assignment-member">
                      <input
                        type="checkbox"
                        checked={Boolean(assignment)}
                        onChange={(event) => {
                          setAssignments((current) => event.target.checked
                            ? [...current, { user_id: member.user_id, role: member.user_id === user.id ? "Owner" : "Responsible" }]
                            : current.filter((item) => item.user_id !== member.user_id));
                        }}
                      />
                      <span>{member.display_name}</span>
                    </label>
                    <select
                      value={assignment?.role || "Responsible"}
                      disabled={!assignment}
                      onChange={(event) => setAssignments((current) => current.map((item) => item.user_id === member.user_id ? { ...item, role: event.target.value } : item))}
                      aria-label={`${member.display_name} task role`}
                    >
                      {["Owner", "Responsible", "Contributor", "Reviewer", "Observer"].map((item) => <option key={item}>{item}</option>)}
                    </select>
                  </div>
                );
              })}
            </section>
          ) : task && (
            <div className="assignment-summary">
              <strong>Assigned to</strong>
              <span>{task.assignments.map((item) => `${item.display_name} · ${item.role}`).join(", ") || "No one assigned"}</span>
            </div>
          )}
          </fieldset>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
            {canEdit ? <button className="button button-primary" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
              {task ? "Save changes" : "Add to my work"}
            </button> : <span className="team-help">You can view this task, but cannot edit it.</span>}
          </div>
        </form>
        {task && (
          <section className="task-workflow" aria-label="Closure approval">
            <h3><CheckCircle2 size={14} /> Closure approval</h3>
            <p className="workflow-status">
              {configuration.require_closure_approval
                ? `Manager approval is required before closing completed tasks. Current: ${task.status}.`
                : `Closure approval is optional. Current: ${task.status}.`}
            </p>
            {closureApprovals.map((approval) => (
              <article className="approval-entry" key={approval.id}>
                <div>
                  <strong>{approval.status} · requested by {approval.requested_by}</strong>
                  {approval.request_note && <span>{approval.request_note}</span>}
                  {approval.decided_by && <span>Decision by {approval.decided_by}{approval.decision_note ? ` · ${approval.decision_note}` : ""}</span>}
                  <time>{new Date(approval.requested_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
                </div>
                {approval.status === "Pending" && canApprove && approval.requested_by !== user.display_name && (
                  <div className="approval-controls">
                    <input value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} placeholder="Decision note (optional)" maxLength={500} />
                    <button type="button" className="button button-outline" disabled={workflowBusy} onClick={() => decideApproval(approval.id, false)}>Reject</button>
                    <button type="button" className="button button-primary" disabled={workflowBusy} onClick={() => decideApproval(approval.id, true)}>Approve & close</button>
                  </div>
                )}
              </article>
            ))}
            {task.status === "Completed" && !closureApprovals.some((approval) => approval.status === "Pending") && canEdit && (
              <form className="approval-request-form" onSubmit={requestClosureApproval}>
                <input value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Add a note for the approver (optional)" maxLength={500} />
                <button className="button button-outline" disabled={workflowBusy}>
                  {workflowBusy ? "Submitting..." : "Request closure"}
                </button>
              </form>
            )}
            {closureApprovals.length === 0 && <p className="history-empty">No closure requests yet.</p>}
          </section>
        )}
        {task && (
          <section className="task-effort" aria-label="Effort tracking">
            <h3><Clock3 size={14} /> Effort tracking</h3>
            <p className="workflow-status">
              Estimated {task.estimated_effort_hours ?? "—"} h · Remaining {task.remaining_effort_hours ?? "—"} h · Logged {task.actual_effort_hours} h
            </p>
            <form className="effort-form" onSubmit={submitEffort}>
              <input aria-label="Work date" type="date" value={effortDate} max={todayString} required disabled={!canEdit} onChange={(event) => setEffortDate(event.target.value)} />
              <input aria-label="Hours worked" type="number" min="0.25" max="24" step="0.25" value={effortHours} onChange={(event) => setEffortHours(event.target.value)} placeholder="Hours" required disabled={!canEdit} />
              <input aria-label="Work note" value={effortNote} onChange={(event) => setEffortNote(event.target.value)} placeholder="What did you work on?" maxLength={500} disabled={!canEdit} />
              <button className="button button-outline" disabled={!canEdit || workflowBusy}>{workflowBusy ? "Saving..." : "Log effort"}</button>
            </form>
            <div className="effort-list">
              {effortEntries.map((entry) => (
                <article className="effort-entry" key={entry.id}>
                  <strong>{entry.hours} h · {entry.user_name} · {entry.work_date}</strong>
                  <span>{entry.note || "Work logged"}</span>
                  <time>{new Date(entry.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
                </article>
              ))}
              {effortEntries.length === 0 && <p className="history-empty">No effort logged yet.</p>}
            </div>
          </section>
        )}
        {task && (
          <section className="task-dependencies" aria-label="Task dependencies">
            <h3><Link2 size={14} /> Dependencies</h3>
            {canEdit && (
              <form className="dependency-form" onSubmit={submitDependency}>
                <label>
                  Task
                  <TaskSearchPicker teamId={task.team_id} excludeId={task.id} value={dependencyTaskId} onChange={setDependencyTaskId} />
                </label>
                <label>
                  Relationship
                  <select value={dependencyType} onChange={(event) => setDependencyType(event.target.value)}>
                    {["Finish-to-Start", "Start-to-Start", "Finish-to-Finish", "Blocked By", "Related To"].map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <button className="button button-outline" disabled={dependencyBusy || !dependencyTaskId}>
                  {dependencyBusy ? "Adding..." : "Add dependency"}
                </button>
              </form>
            )}
            <div className="dependency-list">
              {(dependencyChain.prerequisites.length > 0 || dependencyChain.downstream.length > 0) && (
                <div className="dependency-chain">
                  <strong>Dependency chain</strong>
                  {dependencyChain.prerequisites.length > 0 && (
                    <p><span>Upstream:</span> {dependencyChain.prerequisites.map((item) => `${item.title} (${item.distance} away)`).join(" · ")}</p>
                  )}
                  {dependencyChain.downstream.length > 0 && (
                    <p><span>Downstream:</span> {dependencyChain.downstream.map((item) => `${item.title} (${item.distance} away)`).join(" · ")}</p>
                  )}
                </div>
              )}
              {dependencies.map((dependency) => (
                <article className={`dependency-entry${dependency.conflict ? " dependency-conflict" : ""}`} key={dependency.id}>
                  <div>
                    <strong>
                      {dependency.direction === "depends_on" ? "Depends on" : dependency.direction === "blocks" ? "Blocks" : "Related to"} · {dependency.dependency_type}
                    </strong>
                    <span>{dependency.related_task.title} · {dependency.related_task.status} · due {formatShortDate(dependency.related_task.due_date)}</span>
                    {dependency.conflict && <small role="alert">{dependency.conflict_reason}</small>}
                  </div>
                  {canEdit && <button type="button" className="icon-button" onClick={() => removeDependency(dependency.id)} aria-label={`Remove dependency on ${dependency.related_task.title}`}><X size={15} /></button>}
                </article>
              ))}
              {dependencies.length === 0 && <p className="history-empty">No dependencies linked to this task.</p>}
            </div>
          </section>
        )}
        {task && (
          <section className="task-history" aria-label="Task activity">
            <h3><MessageSquare size={14} /> Activity</h3>
            <form className="comment-form" onSubmit={submitComment}>
              <input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Add a comment or update..." maxLength={1200} required disabled={!canEdit} />
              <button className="button button-outline" disabled={!canEdit || commentBusy || !comment.trim()}>{commentBusy ? "Adding..." : "Comment"}</button>
            </form>
            <div className="history-list">
              {history.map((entry) => (
                <article className="history-entry" key={entry.id}>
                  <span className={`history-marker history-${entry.action}`} />
                  <div>
                    <strong>{entry.actor}</strong>
                    <span>{entry.action === "comment" ? entry.details.comment : entry.action === "created" ? "created this task" : entry.action === "updated" ? `updated ${Object.keys(entry.details.after || {}).join(", ")}` : entry.action}</span>
                    <time>{new Date(entry.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
                  </div>
                </article>
              ))}
              {history.length === 0 && <p className="history-empty">No activity recorded yet.</p>}
            </div>
          </section>
        )}
      </section>
    </div>
  );
}

function StatusMark({ status }) {
  if (["Completed", "Closed"].includes(status)) return <CheckCircle2 size={16} className="status-icon completed" />;
  if (status === "In Progress") return <Clock3 size={16} className="status-icon progress" />;
  if (status === "Blocked") return <AlertCircle size={16} className="status-icon blocked" />;
  return <Circle size={16} className="status-icon planned" />;
}

function TaskSearchPicker({ teamId, excludeId, value, onChange }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!teamId) return undefined;
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api.tasks(teamId, { q: query.trim(), sort: query.trim() ? "due" : "updated", limit: 20 })
        .then((items) => { if (active) setResults(items.filter((item) => item.id !== excludeId)); })
        .catch(() => { if (active) setResults([]); })
        .finally(() => { if (active) setSearching(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [teamId, excludeId, query]);

  return (
    <span className="task-search-picker">
      <span className="search-field"><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks to link" aria-label="Search tasks to link" /></span>
      <select value={value} onChange={(event) => onChange(event.target.value)} required aria-label="Task to link">
        <option value="">{searching ? "Searching..." : results.length ? `Choose from ${results.length} match${results.length === 1 ? "" : "es"}` : "No matching tasks"}</option>
        {results.map((item) => <option key={item.id} value={item.id}>#{item.id} {item.title}</option>)}
      </select>
    </span>
  );
}

function OwnerAvatar({ task }) {
  const owner = taskOwner(task);
  if (!owner) return <span className="owner-avatar owner-empty" title="No owner">–</span>;
  return <span className="owner-avatar" title={`Owner: ${owner}`}>{initials(owner)}</span>;
}

function TaskRow({ task, onEdit, onToggle, onDelete, canToggleTask, canDeleteTask }) {
  const done = ["Completed", "Closed"].includes(task.status);
  const closed = CLOSED_STATUSES.has(task.status);
  const due = relativeDue(task, todayString);
  const status = getTaskStatus(task);
  const meta = [task.project, task.task_type, task.department].filter(Boolean).join(" · ");
  return (
    <article className="task-row">
      <button
        className={`task-check ${done ? "checked" : ""}`}
        title={closed ? "Reopen task" : "Mark as completed"}
        aria-label={closed ? `Reopen ${task.title}` : `Complete ${task.title}`}
        disabled={!canToggleTask(task)}
        onClick={() => onToggle(task)}
      >
        {done && <Check size={12} />}
      </button>
      <button className="task-main" onClick={() => onEdit(task)}>
        <strong className={done ? "task-done" : ""}>{task.title}</strong>
        {meta && <span>{meta}</span>}
      </button>
      <OwnerAvatar task={task} />
      <span className={`priority-badge priority-${task.priority.toLowerCase()}`}>{task.priority}</span>
      <span className={`task-status status-${status.toLowerCase().replaceAll(" ", "-")}`}><StatusMark status={task.status} />{status}</span>
      <span className={`task-due due-${due.tone}`} title={task.due_date ? `Due ${formatShortDate(task.due_date)}` : undefined}>{due.label}</span>
      <span className={`risk-dot risk-${String(task.risk_level || "none").toLowerCase()}`} title={getTaskRiskSummary(task) || "No risk recorded"} />
      {canDeleteTask(task) ? <button className="icon-button task-delete" onClick={() => onDelete(task)} title="Delete task" aria-label={`Delete ${task.title}`}><Trash2 size={14} /></button> : <span />}
    </article>
  );
}

function TaskRowsHeader() {
  return (
    <div className="task-rows-header" aria-hidden="true">
      <span /><span>Task</span><span>Owner</span><span>Priority</span><span>Status</span><span>Due</span><span>Risk</span><span />
    </div>
  );
}

const GROUP_PAGE_SIZE = 8;
const FLAT_PAGE_SIZE = 50;

function usePagedTasks(teamId, filters, pageSize, enabled, refreshKey) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const key = JSON.stringify(filters);

  useEffect(() => {
    if (!teamId || !enabled) return undefined;
    let active = true;
    setLoading(true);
    api.taskPage(teamId, { ...filters, limit: pageSize, offset: 0 })
      .then((page) => { if (active) { setItems(page.items); setTotal(page.total); setError(""); } })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [teamId, key, enabled, refreshKey, pageSize]);

  async function loadMore(count = pageSize) {
    setLoading(true);
    try {
      const page = await api.taskPage(teamId, { ...filters, limit: count, offset: items.length });
      setItems((current) => [...current, ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))]);
      setTotal(page.total);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return { items, total, loading, error, loadMore };
}

function TaskGroup({ teamId, bucket, count, filters, refreshKey, collapsed, onToggleCollapsed, rowProps }) {
  const { items, total, loading, error, loadMore } = usePagedTasks(teamId, filters, GROUP_PAGE_SIZE, !collapsed && count > 0, refreshKey);
  return (
    <section className={`task-group group-${bucket.key}`}>
      <button type="button" className="task-group-header" onClick={onToggleCollapsed} aria-expanded={!collapsed}>
        <ChevronDown size={14} className={collapsed ? "chevron-collapsed" : ""} />
        <strong>{bucket.label}</strong>
        <span className="group-count">{count}</span>
        {bucket.hint && <small>{bucket.hint}</small>}
      </button>
      {!collapsed && (
        <div className="task-rows">
          {items.map((task) => <TaskRow key={task.id} task={task} {...rowProps} />)}
          {error && <p className="search-error" role="alert">{error}</p>}
          {items.length < total && (
            <button type="button" className="show-more" onClick={() => loadMore(25)} disabled={loading}>
              {loading ? "Loading..." : `Show ${Math.min(25, total - items.length)} more · ${total - items.length} remaining`}
            </button>
          )}
          {loading && items.length === 0 && <div className="group-loading"><LoaderCircle className="spin" size={15} /> Loading…</div>}
        </div>
      )}
    </section>
  );
}

const TASK_FILTER_FIELDS = ["status", "priority", "risk_level", "owner_id", "project_id", "department_id", "category", "task_type", "due_from", "due_to"];
const EMPTY_TASK_FILTERS = Object.fromEntries(TASK_FILTER_FIELDS.map((key) => [key, ""]));

function readStoredJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function TasksView({ teamId, initialParams, members, projects, departments, configuration, refreshKey, rowProps }) {
  const [mine, setMine] = useState(initialParams.mine !== undefined ? initialParams.mine === "1" : readStoredJson("daymark-tasks-mine", true));
  const [scope, setScope] = useState(initialParams.scope || "open");
  const [sort, setSort] = useState(initialParams.sort || "due");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filters, setFilters] = useState({ ...EMPTY_TASK_FILTERS, ...Object.fromEntries(TASK_FILTER_FIELDS.filter((key) => initialParams[key]).map((key) => [key, initialParams[key]])) });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState(() => readStoredJson("daymark-collapsed-groups", {}));
  const [savedFilters, setSavedFilters] = useState([]);
  const [selectedSavedFilter, setSelectedSavedFilter] = useState("");
  const [newFilterName, setNewFilterName] = useState(null);
  const [savingFilter, setSavingFilter] = useState(false);

  useEffect(() => { localStorage.setItem("daymark-tasks-mine", JSON.stringify(mine)); }, [mine]);
  useEffect(() => { localStorage.setItem("daymark-collapsed-groups", JSON.stringify(collapsed)); }, [collapsed]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const baseFilters = { ...filters, q: debouncedQuery, mine: mine ? "true" : "" };
  const baseKey = JSON.stringify(baseFilters);

  useEffect(() => {
    if (!teamId) return undefined;
    let active = true;
    api.taskSummary(teamId, { ...baseFilters, scope })
      .then((next) => { if (active) { setSummary(next); setError(""); } })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [teamId, baseKey, scope, refreshKey]);

  useEffect(() => {
    if (!teamId) return undefined;
    let active = true;
    setSelectedSavedFilter("");
    api.savedFilters(teamId)
      .then((items) => { if (active) setSavedFilters(items); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [teamId]);

  const grouped = sort === "due" && ["open", "overdue", "blocked"].includes(scope);
  const flat = usePagedTasks(teamId, { ...baseFilters, scope, sort }, FLAT_PAGE_SIZE, !grouped, refreshKey);
  const buckets = dueBuckets(summary?.today || todayString).map((bucket) => ({
    ...bucket,
    hint: bucket.key === "this_week" ? `until ${formatDay(bucket.due_to)}` : bucket.key === "next_week" ? `${formatDay(bucket.due_from)} – ${formatDay(bucket.due_to)}` : "",
  }));

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setSelectedSavedFilter("");
  }

  function clearAll() {
    setFilters(EMPTY_TASK_FILTERS);
    setQuery("");
    setSelectedSavedFilter("");
  }

  function applySavedFilter(savedFilter) {
    const values = savedFilter.filters;
    setFilters({ ...EMPTY_TASK_FILTERS, ...Object.fromEntries(TASK_FILTER_FIELDS.filter((key) => values[key]).map((key) => [key, values[key]])) });
    setQuery(values.q || "");
    if (values.mine !== undefined) setMine(values.mine === "true");
    if (values.scope) setScope(values.scope);
    if (values.sort) setSort(values.sort);
    setSelectedSavedFilter(String(savedFilter.id));
  }

  async function saveCurrentFilter(event) {
    event.preventDefault();
    if (!newFilterName?.trim()) return;
    setSavingFilter(true);
    try {
      const values = { ...filters, q: query.trim(), mine: mine ? "true" : "false", scope, sort };
      const savedFilter = await api.createSavedFilter(teamId, {
        name: newFilterName,
        filters: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "").map(([key, value]) => [key, String(value)])),
      });
      setSavedFilters((current) => [...current, savedFilter].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedSavedFilter(String(savedFilter.id));
      setNewFilterName(null);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingFilter(false);
    }
  }

  async function deleteSelectedFilter() {
    try {
      await api.deleteSavedFilter(teamId, selectedSavedFilter);
      setSavedFilters((current) => current.filter((item) => String(item.id) !== selectedSavedFilter));
      setSelectedSavedFilter("");
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  const labelFor = {
    status: (value) => value,
    priority: (value) => value,
    risk_level: (value) => `${value} risk`,
    owner_id: (value) => `Owner: ${members.find((member) => String(member.user_id) === String(value))?.display_name || value}`,
    project_id: (value) => projects.find((item) => String(item.id) === String(value))?.name || "Project",
    department_id: (value) => departments.find((item) => String(item.id) === String(value))?.name || "Department",
    category: (value) => `Category: ${value}`,
    task_type: (value) => value,
    due_from: (value) => `Due from ${formatShortDate(value)}`,
    due_to: (value) => `Due until ${formatShortDate(value)}`,
  };
  const chips = TASK_FILTER_FIELDS.filter((key) => filters[key]).map((key) => ({ key, label: labelFor[key](filters[key]) }));
  const scopeCounts = summary?.scopes || {};
  const groupCount = summary?.total ?? 0;

  return (
    <section className="tasks-view">
      <div className="tasks-toolbar">
        <div className="segmented" role="group" aria-label="Whose tasks">
          <button type="button" className={mine ? "active" : ""} onClick={() => { setMine(true); setSelectedSavedFilter(""); }}>My tasks</button>
          <button type="button" className={!mine ? "active" : ""} onClick={() => { setMine(false); setSelectedSavedFilter(""); }}>Everyone</button>
        </div>
        <label className="search-field tasks-search"><Search size={14} /><input value={query} onChange={(event) => { setQuery(event.target.value); setSelectedSavedFilter(""); }} placeholder="Search title, people, project…" aria-label="Search tasks" /></label>
        <div className="toolbar-popover-anchor">
          <button type="button" className={`button button-outline filters-button ${chips.length ? "has-filters" : ""}`} onClick={() => setFiltersOpen((value) => !value)} aria-expanded={filtersOpen}>
            <ListFilter size={14} /> Filters{chips.length > 0 && <span className="filter-badge">{chips.length}</span>}
          </button>
          {filtersOpen && (
            <div className="filters-popover" role="dialog" aria-label="Task filters">
              <div className="filters-grid">
                <label>Status<select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)}><option value="">Any</option>{configuration.lookups.statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Priority<select value={filters.priority} onChange={(event) => updateFilter("priority", event.target.value)}><option value="">Any</option>{configuration.lookups.priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Risk level<select value={filters.risk_level} onChange={(event) => updateFilter("risk_level", event.target.value)}><option value="">Any</option>{configuration.lookups.risk_levels.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Owner<select value={filters.owner_id} onChange={(event) => updateFilter("owner_id", event.target.value)}><option value="">Anyone</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select></label>
                <label>Project<select value={filters.project_id} onChange={(event) => updateFilter("project_id", event.target.value)}><option value="">Any</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label>Department<select value={filters.department_id} onChange={(event) => updateFilter("department_id", event.target.value)}><option value="">Any</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label>Task type<select value={filters.task_type} onChange={(event) => updateFilter("task_type", event.target.value)}><option value="">Any</option>{configuration.lookups.task_types.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Category<select value={filters.category} onChange={(event) => updateFilter("category", event.target.value)}><option value="">Any</option>{configuration.lookups.categories.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Due from<input type="date" value={filters.due_from} onChange={(event) => updateFilter("due_from", event.target.value)} /></label>
                <label>Due until<input type="date" value={filters.due_to} onChange={(event) => updateFilter("due_to", event.target.value)} /></label>
              </div>
              <div className="filters-actions">
                <button type="button" className="text-button" onClick={clearAll}>Clear all</button>
                <button type="button" className="button button-primary" onClick={() => setFiltersOpen(false)}>Done</button>
              </div>
            </div>
          )}
        </div>
        <label className="filter-field sort-field"><span>Sort</span><select value={sort} onChange={(event) => { setSort(event.target.value); setSelectedSavedFilter(""); }} aria-label="Sort tasks">{TASK_SORTS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select><ChevronDown size={13} /></label>
        <div className="saved-views">
          <label className="filter-field"><Save size={13} /><select value={selectedSavedFilter} onChange={(event) => { const savedFilter = savedFilters.find((item) => String(item.id) === event.target.value); if (savedFilter) applySavedFilter(savedFilter); else setSelectedSavedFilter(""); }} aria-label="Saved views"><option value="">Saved views</option>{savedFilters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><ChevronDown size={13} /></label>
          {selectedSavedFilter
            ? <button type="button" className="icon-button" onClick={deleteSelectedFilter} title="Delete saved view" aria-label="Delete saved view"><Trash2 size={14} /></button>
            : <button type="button" className="icon-button" onClick={() => setNewFilterName(newFilterName === null ? "" : null)} title="Save current view" aria-label="Save current view"><Plus size={14} /></button>}
        </div>
      </div>
      {newFilterName !== null && (
        <form className="save-filter-form" onSubmit={saveCurrentFilter}>
          <input autoFocus aria-label="Saved view name" value={newFilterName} onChange={(event) => setNewFilterName(event.target.value)} placeholder="Name this view" maxLength={80} required />
          <button type="submit" className="button button-outline" disabled={savingFilter}>Save view</button>
          <button type="button" className="icon-button" onClick={() => setNewFilterName(null)} aria-label="Cancel saving view"><X size={14} /></button>
        </form>
      )}
      <div className="scope-tabs" role="tablist" aria-label="Task scope">
        {TASK_SCOPES.map((item) => (
          <button key={item.key} type="button" role="tab" aria-selected={scope === item.key} className={`scope-tab scope-${item.key} ${scope === item.key ? "active" : ""}`} onClick={() => { setScope(item.key); setSelectedSavedFilter(""); }}>
            {item.label}<span>{scopeCounts[item.key] ?? "–"}</span>
          </button>
        ))}
      </div>
      {(chips.length > 0 || query.trim()) && (
        <div className="filter-chips">
          {query.trim() && <span className="filter-chip">“{query.trim()}”<button type="button" onClick={() => setQuery("")} aria-label="Clear search"><X size={12} /></button></span>}
          {chips.map((chip) => <span className="filter-chip" key={chip.key}>{chip.label}<button type="button" onClick={() => updateFilter(chip.key, "")} aria-label={`Remove ${chip.label}`}><X size={12} /></button></span>)}
          <button type="button" className="text-button" onClick={clearAll}>Clear all</button>
        </div>
      )}
      {error && <p className="search-error" role="alert">{error}</p>}
      <div className="task-list-card">
        <TaskRowsHeader />
        {summary && groupCount === 0 ? (
          <div className="list-empty">
            <span className="empty-art"><LayoutGrid size={21} /></span>
            <strong>{scope === "overdue" ? "Nothing overdue. Nice." : "Nothing matches just yet."}</strong>
            <span>{chips.length || query ? "Try loosening your search or filters." : mine ? "Switch to Everyone to see the rest of the workspace." : "Add a task to get started."}</span>
          </div>
        ) : grouped ? (
          buckets.map((bucket) => {
            const range = intersectRange(bucket, filters);
            const count = summary?.buckets?.[bucket.key] ?? 0;
            if (!range || !count) return null;
            const collapseKey = `${scope}:${bucket.key}`;
            return (
              <TaskGroup
                key={bucket.key}
                teamId={teamId}
                bucket={bucket}
                count={count}
                filters={{ ...baseFilters, ...range, scope, sort }}
                refreshKey={refreshKey}
                collapsed={Boolean(collapsed[collapseKey])}
                onToggleCollapsed={() => setCollapsed((current) => ({ ...current, [collapseKey]: !current[collapseKey] }))}
                rowProps={rowProps}
              />
            );
          })
        ) : (
          <div className="task-rows">
            {flat.items.map((task) => <TaskRow key={task.id} task={task} {...rowProps} />)}
            {flat.error && <p className="search-error" role="alert">{flat.error}</p>}
            {flat.loading && flat.items.length === 0 && <div className="group-loading"><LoaderCircle className="spin" size={15} /> Loading…</div>}
            {flat.items.length < flat.total && (
              <button type="button" className="show-more" onClick={() => flat.loadMore()} disabled={flat.loading}>
                {flat.loading ? "Loading..." : `Load ${Math.min(FLAT_PAGE_SIZE, flat.total - flat.items.length)} more · ${flat.total - flat.items.length} remaining`}
              </button>
            )}
          </div>
        )}
        <div className="list-footer"><span>{summary ? <><strong>{groupCount}</strong> task{groupCount === 1 ? "" : "s"} {mine ? "assigned to you" : "in this workspace"}</> : "Loading…"}</span></div>
      </div>
    </section>
  );
}

function BoardColumn({ teamId, projectId, status, mine, query, refreshKey, dragged, busy, onDrag, onMove, onEdit, canEditTask }) {
  const { items, total, loading, error, loadMore } = usePagedTasks(
    teamId,
    { status, exact_status: "true", scope: "all", mine: mine ? "true" : "", q: query, sort: "due", ...(projectId === null ? { without_project: true } : { project_id: projectId }) },
    20,
    true,
    refreshKey,
  );
  const canDrop = dragged && dragged.project_id === projectId && !busy && canMoveTask(dragged, status, canEditTask(dragged));
  return (
    <section
      className={`board-column${canDrop ? " board-drop-target" : ""}`}
      aria-label={`${status} column`}
      onDragOver={(event) => {
        if (canDrop) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      }}
      onDrop={(event) => {
        if (!canDrop) return;
        event.preventDefault();
        onMove(dragged, status);
        onDrag(null);
      }}
    >
      <header className="board-column-heading">
        <h2>{status}</h2><span className="group-count">{loading && !items.length ? "…" : total}</span>
      </header>
      <div className="board-cards">
        {items.map((task) => {
          const canEdit = canEditTask(task);
          const canMove = task.allowed_statuses.some((next) => canMoveTask(task, next, canEdit));
          const due = relativeDue(task, todayString);
          return (
            <article
              key={task.id}
              className="board-card"
              draggable={canMove && !busy}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(task.id));
                onDrag(task);
              }}
              onDragEnd={() => onDrag(null)}
            >
              <button type="button" className="board-card-title" onClick={() => onEdit(task)}>{task.title}</button>
              {task.project && <span className="board-project">{task.project}</span>}
              <div className="board-card-meta">
                <span className={`priority-badge priority-${task.priority.toLowerCase()}`}>{task.priority}</span>
                <span className={`task-due due-${due.tone}`}>{due.label}</span>
                <OwnerAvatar task={task} />
              </div>
              <label className="board-move">
                <span>Move to</span>
                <select
                  aria-label={`Move ${task.title} to status`}
                  value={task.status}
                  disabled={!canMove || busy}
                  onChange={(event) => onMove(task, event.target.value)}
                >
                  {task.allowed_statuses.map((next) => <option key={next} value={next}>{next}</option>)}
                </select>
              </label>
            </article>
          );
        })}
        {error && <p className="search-error" role="alert">{error}</p>}
        {loading && !items.length && <div className="group-loading"><LoaderCircle className="spin" size={15} /> Loading…</div>}
        {!loading && !error && !items.length && <p className="board-empty">No tasks</p>}
        {items.length < total && (
          <button type="button" className="show-more" onClick={() => loadMore()} disabled={loading}>
            {loading ? "Loading..." : `Show more · ${total - items.length} remaining`}
          </button>
        )}
      </div>
    </section>
  );
}

function BoardView({ teamId, projects, configuration, refreshKey, onEdit, canEditTask, onMove }) {
  const [mine, setMine] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [dragged, setDragged] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState({ unassigned: true });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function moveTask(task, status) {
    if (busy || !canMoveTask(task, status, canEditTask(task))) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await onMove(task, status);
      setMessage(`${task.title} moved to ${status}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="board-view">
      <div className="tasks-toolbar">
        <div className="segmented" role="group" aria-label="Whose tasks">
          <button type="button" className={mine ? "active" : ""} onClick={() => setMine(true)}>My tasks</button>
          <button type="button" className={!mine ? "active" : ""} onClick={() => setMine(false)}>Everyone</button>
        </div>
        <label className="search-field tasks-search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search title, people, project…" aria-label="Search board tasks" /></label>
      </div>
      <p className="board-help">Expand a project to manage its tasks. Drag between statuses within that project, or use a card's status menu. Change a task's project in its edit form.</p>
      {error && <p className="search-error" role="alert">{error}</p>}
      <p className="board-announcement" role="status">{message}</p>
      {[...projects, { id: null, name: "No project" }].map((project) => {
        const key = project.id ?? "unassigned";
        const open = Boolean(expanded[key]);
        return <section className="board-swimlane" key={key} aria-label={`Project: ${project.name}`}>
          <h2><button type="button" className="board-lane-toggle" aria-expanded={open} onClick={() => setExpanded((current) => ({ ...current, [key]: !current[key] }))}><ChevronDown size={16} className={open ? "" : "chevron-collapsed"} />{project.name}</button></h2>
          {open && <div className="board-columns" aria-label={`${project.name} task board`}>
            {configuration.lookups.statuses.map((status) => (
              <BoardColumn key={JSON.stringify([status, mine, debouncedQuery, refreshKey])} teamId={teamId} projectId={project.id} status={status} mine={mine} query={debouncedQuery} refreshKey={refreshKey} dragged={dragged} busy={busy} onDrag={setDragged} onMove={moveTask} onEdit={onEdit} canEditTask={canEditTask} />
            ))}
          </div>}
        </section>;
      })}
    </section>
  );
}

function TimelineView({ teamId, refreshKey, onEdit }) {
  const [mine, setMine] = useState(() => readStoredJson("daymark-timeline-mine", true));
  const [range, setRange] = useState(() => readStoredJson("daymark-timeline-range", "4w"));
  const [anchor, setAnchor] = useState(todayString);
  const [showDone, setShowDone] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readStoredJson("daymark-timeline-collapsed", {}));
  const [page, setPage] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const window_ = useMemo(() => timelineWindow(anchor, range), [anchor, range]);

  useEffect(() => { localStorage.setItem("daymark-timeline-mine", JSON.stringify(mine)); }, [mine]);
  useEffect(() => { localStorage.setItem("daymark-timeline-range", JSON.stringify(range)); }, [range]);
  useEffect(() => { localStorage.setItem("daymark-timeline-collapsed", JSON.stringify(collapsed)); }, [collapsed]);

  useEffect(() => {
    if (!teamId) return undefined;
    let active = true;
    setLoading(true);
    api.taskPage(teamId, {
      mine: mine ? "true" : "",
      scope: showDone ? "all" : "open",
      active_from: window_.start,
      active_to: window_.end,
      sort: "start",
      limit: 500,
    })
      .then((next) => { if (active) { setPage(next); setError(""); } })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [teamId, mine, showDone, window_.start, window_.end, refreshKey]);

  const groups = groupByProject(page.items);
  const columnCount = window_.columns.length;
  const columnWidth = range === "2w" ? 56 : range === "4w" ? 34 : 72;
  const todayOffset = todayString >= window_.start && todayString <= window_.end
    ? ((daysBetween(window_.start, todayString) + 0.5) / window_.totalDays) * 100
    : null;
  const trackStyle = { backgroundSize: `calc(100% / ${columnCount}) 100%` };

  return (
    <section className="timeline-view">
      <div className="tasks-toolbar">
        <div className="segmented" role="group" aria-label="Whose tasks">
          <button type="button" className={mine ? "active" : ""} onClick={() => setMine(true)}>My tasks</button>
          <button type="button" className={!mine ? "active" : ""} onClick={() => setMine(false)}>Everyone</button>
        </div>
        <div className="segmented" role="group" aria-label="Timeline range">
          {TIMELINE_RANGES.map((item) => <button key={item.key} type="button" className={range === item.key ? "active" : ""} onClick={() => setRange(item.key)}>{item.label}</button>)}
        </div>
        <div className="timeline-nav">
          <button type="button" className="icon-button" onClick={() => setAnchor(shiftAnchor(anchor, range, -1))} aria-label="Previous period"><ChevronLeft size={16} /></button>
          <button type="button" className="button button-outline" onClick={() => setAnchor(todayString)}>Today</button>
          <button type="button" className="icon-button" onClick={() => setAnchor(shiftAnchor(anchor, range, 1))} aria-label="Next period"><ChevronRight size={16} /></button>
          <strong>{formatDay(window_.start)} – {formatDay(window_.end)} {parseDate(window_.end).getFullYear()}</strong>
        </div>
        <label className="toggle-field"><input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> Show completed</label>
        <div className="timeline-key">
          <span><i className="key-dot key-planned" /> Planned</span>
          <span><i className="key-dot key-active" /> In progress</span>
          <span><i className="key-dot key-blocked" /> Blocked</span>
          <span><i className="key-dot key-overdue" /> Overdue</span>
          {showDone && <span><i className="key-dot key-completed" /> Done</span>}
        </div>
      </div>
      {error && <p className="search-error" role="alert">{error}</p>}
      {page.total > page.items.length && <p className="timeline-truncated">Showing the first {page.items.length} of {page.total} tasks in this period. Switch to “My tasks” or a shorter range to see everything.</p>}
      <div className="timeline-card">
        <div className="tl-scroll">
          <div className="tl-grid" style={{ minWidth: `${240 + columnCount * columnWidth}px` }}>
            <div className="tl-head">
              <div className="tl-corner">{loading ? "Loading…" : `${page.total} task${page.total === 1 ? "" : "s"} · ${groups.length} project${groups.length === 1 ? "" : "s"}`}</div>
              <div className="tl-dates" style={{ gridTemplateColumns: `repeat(${columnCount}, 1fr)` }}>
                {window_.columns.map((column, index) => {
                  const isToday = column.start <= todayString && todayString <= column.end;
                  const day = parseDate(column.start);
                  const monthStart = index === 0 || (range === "quarter" ? parseDate(window_.columns[index - 1].start).getMonth() !== day.getMonth() : day.getDate() === 1);
                  return (
                    <div key={column.key} className={`tl-date ${column.weekend ? "weekend" : ""} ${isToday ? "today" : ""} ${monthStart ? "month-start" : ""}`}>
                      <span className="tl-month">{monthStart ? day.toLocaleDateString("en", { month: "short" }) : "\u00a0"}</span>
                      <strong>{column.label}</strong>
                      <small>{column.sublabel}</small>
                    </div>
                  );
                })}
              </div>
            </div>
            {!loading && groups.length === 0 && <div className="timeline-empty"><span>Nothing scheduled in this period.</span> Try another range{mine ? " or switch to Everyone" : ""}.</div>}
            {groups.map((group) => {
              const isCollapsed = Boolean(collapsed[group.key]);
              return (
                <div className="tl-group" key={group.key}>
                  <div className="tl-group-row">
                    <button type="button" className="tl-group-label" onClick={() => setCollapsed((current) => ({ ...current, [group.key]: !current[group.key] }))} aria-expanded={!isCollapsed}>
                      <ChevronDown size={13} className={isCollapsed ? "chevron-collapsed" : ""} />
                      <strong>{group.label}</strong><span className="group-count">{group.tasks.length}</span>
                    </button>
                    <div className="tl-track tl-group-track" style={trackStyle}>
                      {todayOffset !== null && <span className="today-line" style={{ left: `${todayOffset}%` }} />}
                    </div>
                  </div>
                  {!isCollapsed && group.tasks.map((task) => {
                    const placement = barPlacement(task, window_);
                    const closed = CLOSED_STATUSES.has(task.status);
                    const barClass = closed
                      ? "bar-completed"
                      : task.due_date < todayString ? "bar-overdue"
                        : task.status === "Blocked" ? "bar-blocked"
                          : task.status === "In Progress" ? "bar-active" : "bar-planned";
                    const owner = taskOwner(task);
                    return (
                      <div className="tl-row" key={task.id}>
                        <button type="button" className="tl-task" onClick={() => onEdit(task)} title={task.title}>
                          <StatusMark status={task.status} />
                          <span>{task.title}</span>
                          {owner && <span className="owner-avatar owner-small" title={owner}>{initials(owner)}</span>}
                        </button>
                        <div className="tl-track" style={trackStyle}>
                          {todayOffset !== null && <span className="today-line" style={{ left: `${todayOffset}%` }} />}
                          {placement && (
                            <button
                              type="button"
                              className={`timeline-bar ${barClass} ${placement.clippedStart ? "clip-start" : ""} ${placement.clippedEnd ? "clip-end" : ""}`}
                              style={{ left: `${placement.left}%`, width: `${placement.width}%` }}
                              title={`${task.title}\n${formatShortDate(task.start_date)} – ${formatShortDate(task.due_date)} · ${getTaskStatus(task)}${task.progress_percent ? ` · ${task.progress_percent}%` : ""}`}
                              onClick={() => onEdit(task)}
                            >
                              <span>{task.title}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function OverviewList({ title, icon, loading, tasks, empty, onOpen, onSeeAll, total }) {
  return (
    <article className="overview-panel">
      <header><span className="overview-panel-title">{icon}<strong>{title}</strong>{total !== undefined && <span className="group-count">{total}</span>}</span>{onSeeAll && <button type="button" className="text-button" onClick={onSeeAll}>See all <ArrowRight size={13} /></button>}</header>
      {loading ? <div className="group-loading"><LoaderCircle className="spin" size={15} /> Loading…</div> : tasks.length === 0 ? <p className="overview-empty">{empty}</p> : (
        <ul>
          {tasks.map((task) => {
            const due = relativeDue(task, todayString);
            return (
              <li key={task.id}>
                <button type="button" onClick={() => onOpen(task)}>
                  <StatusMark status={task.status} />
                  <span className="overview-task-title">{task.title}<small>{[task.project, taskOwner(task)].filter(Boolean).join(" · ")}</small></span>
                  <span className={`task-due due-${due.tone}`}>{due.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

function OverviewView({ teamId, summary, refreshKey, onOpenTask, onOpenTaskId, navigate }) {
  const [attention, setAttention] = useState({ items: [], total: 0 });
  const [week, setWeek] = useState({ items: [], total: 0 });
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const bounds = weekBoundaries(todayString);

  useEffect(() => {
    if (!teamId) return undefined;
    let active = true;
    setLoading(true);
    Promise.all([
      api.taskPage(teamId, { mine: "true", scope: "overdue", sort: "due", limit: 6 }),
      api.taskPage(teamId, { mine: "true", scope: "open", sort: "due", due_from: bounds.today, due_to: bounds.weekEnd, limit: 6 }),
      api.teamActivity(teamId, 12),
    ])
      .then(([nextAttention, nextWeek, nextActivity]) => {
        if (!active) return;
        setAttention(nextAttention);
        setWeek(nextWeek);
        setActivity(nextActivity);
      })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [teamId, refreshKey]);

  const scopes = summary?.team?.scopes;
  const mineScopes = summary?.mine?.scopes;
  const cards = [
    { key: "open", caption: "OPEN WORK", label: "Open tasks", icon: <LayoutGrid size={16} />, value: scopes?.open, mine: mineScopes?.open, params: { scope: "open" } },
    { key: "week", caption: "COMING UP", label: "Due this week", icon: <CalendarDays size={16} />, iconClass: "icon-amber", value: summary?.team?.buckets?.this_week, mine: summary?.mine?.buckets?.this_week, params: { scope: "open", due_from: bounds.today, due_to: bounds.weekEnd } },
    { key: "overdue", caption: "NEEDS ATTENTION", label: "Overdue", icon: <Clock3 size={16} />, iconClass: "icon-lilac", value: scopes?.overdue, mine: mineScopes?.overdue, params: { scope: "overdue" } },
    { key: "blocked", caption: "AT RISK", label: "Blocked", icon: <AlertCircle size={16} />, iconClass: "icon-amber", value: scopes?.blocked, mine: mineScopes?.blocked, params: { scope: "blocked" } },
    { key: "done", caption: "COMPLETE", label: "Done", icon: <CheckCircle2 size={16} />, iconClass: "icon-green", value: scopes?.done, mine: mineScopes?.done, params: { scope: "done", sort: "updated" } },
  ];

  return (
    <>
      <section className="stats-grid" aria-label="Task summary">
        {cards.map((card) => (
          <button type="button" key={card.key} className={`stat-card ${card.key === "open" ? "stat-total" : ""}`} onClick={() => navigate("tasks", { ...card.params, mine: "0" })}>
            <div className="stat-top"><span className={`stat-icon ${card.iconClass || ""}`}>{card.icon}</span><span className="stat-caption">{card.caption}</span><ArrowRight size={15} className="stat-more" /></div>
            <strong>{card.value ?? "–"}</strong>
            <span className="stat-label">{card.label}</span>
            <small className="stat-mine">{card.mine ?? "–"} assigned to you</small>
          </button>
        ))}
      </section>
      <section className="overview-grid">
        <OverviewList title="Overdue for you" icon={<Clock3 size={15} />} loading={loading} tasks={attention.items} total={attention.total} empty="Nothing overdue on your plate." onOpen={onOpenTask} onSeeAll={() => navigate("tasks", { scope: "overdue", mine: "1" })} />
        <OverviewList title="Due this week" icon={<CalendarDays size={15} />} loading={loading} tasks={week.items} total={week.total} empty="Nothing else due this week." onOpen={onOpenTask} onSeeAll={() => navigate("tasks", { scope: "open", mine: "1", due_from: bounds.today, due_to: bounds.weekEnd })} />
        <article className="overview-panel">
          <header><span className="overview-panel-title"><MessageSquare size={15} /><strong>Recent activity</strong></span></header>
          {loading ? <div className="group-loading"><LoaderCircle className="spin" size={15} /> Loading…</div> : activity.length === 0 ? <p className="overview-empty">No activity yet.</p> : (
            <ul className="activity-list">
              {activity.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => onOpenTaskId(entry.task_id)}>
                    <span className="owner-avatar owner-small">{initials(entry.actor)}</span>
                    <span className="overview-task-title"><span><strong>{entry.actor || "Someone"}</strong> {describeActivity(entry)}</span><small>{entry.task_title} · {formatRelativeTime(entry.created_at)}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>
    </>
  );
}

function formatRelativeTime(value) {
  const timestamp = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`).getTime();
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatShortDate(String(value).slice(0, 10));
}

function describeActivity(entry) {
  const details = entry.details || {};
  switch (entry.action) {
    case "created": return "created a task";
    case "comment": return `commented “${String(details.comment || "").slice(0, 70)}${String(details.comment || "").length > 70 ? "…" : ""}”`;
    case "assigned": return "changed assignments";
    case "dependency_added": return `linked a ${details.dependency_type || ""} dependency`.replace("  ", " ");
    case "effort_logged": return `logged ${details.hours ?? "?"}h${details.note ? ` (${details.note})` : ""}`;
    case "closure_approval_requested": return "requested closure approval";
    case "closure_approval_rejected": return "rejected closure";
    case "closure_approval_approved": return "approved closure";
    case "updated": {
      const after = details.after || {};
      if (after.status) return `moved to ${after.status}`;
      const fields = Object.keys(after).map((key) => key.replaceAll("_", " "));
      return fields.length ? `updated ${fields.slice(0, 3).join(", ")}` : "updated a task";
    }
    default: return entry.action.replaceAll("_", " ");
  }
}

const NOTIFICATION_EVENT_LABELS = {
  task_assigned: "Task assigned",
  task_reassigned: "Task reassigned",
  status_changed: "Status changed",
  comment_added: "Comment added",
  risk_increased: "Risk increased",
  task_due_soon: "Task near due date",
  task_overdue: "Overdue escalation",
  approval_requested: "Closure approval requested",
  approval_decided: "Closure approval decided",
};

function WorkspaceConfigurationModal({ configuration, deliveryHealth, onClose, onSave }) {
  const [lookupText, setLookupText] = useState(() => Object.fromEntries(
    Object.entries(configuration.lookups).map(([key, values]) => [key, values.join("\n")]),
  ));
  const [transitionText, setTransitionText] = useState(() =>
    configuration.lookups.statuses
      .map((status) => `${status}: ${(configuration.status_transitions[status] || []).join(", ")}`)
      .join("\n"),
  );
  const [enabledEvents, setEnabledEvents] = useState(configuration.notifications.enabled_events);
  const [reminderIntervals, setReminderIntervals] = useState(
    configuration.notifications.reminder_intervals_days.join(", "),
  );
  const [requireCompleteProgress, setRequireCompleteProgress] = useState(
    configuration.require_complete_progress,
  );
  const [requireClosureApproval, setRequireClosureApproval] = useState(
    configuration.require_closure_approval,
  );
  const [escalationIntervals, setEscalationIntervals] = useState(
    configuration.notifications.escalation_after_days.join(", "),
  );
  const [channels, setChannels] = useState(
    configuration.notifications.channels || ["in_app"],
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function parseLines(value) {
    return value.split("\n").map((item) => item.trim()).filter(Boolean);
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const lookups = Object.fromEntries(
        Object.entries(lookupText).map(([key, value]) => [key, parseLines(value)]),
      );
      const statusTransitions = {};
      for (const line of transitionText.split("\n").map((item) => item.trim()).filter(Boolean)) {
        const separator = line.indexOf(":");
        if (separator < 1) throw new Error("Write each workflow rule as 'Status: Next, Next'.");
        const status = line.slice(0, separator).trim();
        const nextStatuses = line.slice(separator + 1).split(",").map((item) => item.trim()).filter(Boolean);
        statusTransitions[status] = nextStatuses;
      }
      const intervalStrings = reminderIntervals.trim()
        ? reminderIntervals.split(",").map((value) => value.trim())
        : [];
      const intervals = intervalStrings.map(Number);
      if (intervalStrings.some((value) => !value)
        || intervals.some((value) => !Number.isInteger(value) || value < 1 || value > 30)) {
        throw new Error("Enter reminder intervals as whole numbers from 1 to 30.");
      }
      const escalationStrings = escalationIntervals.trim()
        ? escalationIntervals.split(",").map((value) => value.trim())
        : [];
      const escalations = escalationStrings.map(Number);
      if (escalationStrings.some((value) => !value)
        || escalations.some((value) => !Number.isInteger(value) || value < 1 || value > 90)) {
        throw new Error("Enter escalation intervals as whole numbers from 1 to 90.");
      }
      await onSave({
        lookups,
        status_transitions: statusTransitions,
        require_complete_progress: requireCompleteProgress,
        require_closure_approval: requireClosureApproval,
        notifications: {
          enabled_events: enabledEvents,
          reminder_intervals_days: intervals,
          escalation_after_days: escalations,
          channels,
        },
      });
      onClose();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function updateEvent(eventName, enabled) {
    setEnabledEvents((current) => enabled
      ? [...current, eventName]
      : current.filter((item) => item !== eventName));
  }

  function updateChannel(channel, enabled) {
    setChannels((current) => enabled
      ? [...current, channel]
      : current.filter((item) => item !== channel));
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="task-modal configuration-modal" role="dialog" aria-modal="true" aria-labelledby="configuration-title">
        <div className="modal-heading">
          <div><span className="eyebrow">ADMINISTRATOR CONTROLS</span><h2 id="configuration-title">Workspace configuration</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close configuration"><X size={18} /></button>
        </div>
        <form className="configuration-form" onSubmit={submit}>
          <h3>Lookup values <span>One value per line</span></h3>
          <div className="configuration-grid">
            {[
              ["statuses", "Statuses"],
              ["priorities", "Priorities"],
              ["risk_levels", "Risk levels"],
              ["risk_categories", "Risk categories"],
              ["categories", "Task categories"],
              ["task_types", "Task types"],
            ].map(([key, label]) => (
              <label key={key}>{label}<textarea rows={4} value={lookupText[key]} onChange={(event) => setLookupText((current) => ({ ...current, [key]: event.target.value }))} /></label>
            ))}
          </div>
          <label>
            Allowed status transitions <span className="configuration-help">One rule per line: Current status: Allowed next statuses</span>
            <textarea rows={8} value={transitionText} onChange={(event) => setTransitionText(event.target.value)} />
          </label>
          <p className="configuration-note">Keep the built-in statuses and add a transition rule for each new status.</p>
          <label className="configuration-checkbox">
            <input type="checkbox" checked={requireCompleteProgress} onChange={(event) => setRequireCompleteProgress(event.target.checked)} />
            Require 100% task progress before completion
          </label>
          <label className="configuration-checkbox">
            <input type="checkbox" checked={requireClosureApproval} onChange={(event) => setRequireClosureApproval(event.target.checked)} />
            Require Manager/Administrator approval before closure
          </label>
          <h3>Notifications</h3>
          <div className="notification-preferences">
            {Object.entries(NOTIFICATION_EVENT_LABELS).map(([eventName, label]) => (
              <label className="configuration-checkbox" key={eventName}>
                <input type="checkbox" checked={enabledEvents.includes(eventName)} onChange={(event) => updateEvent(eventName, event.target.checked)} />
                {label}
              </label>
            ))}
          </div>
          <label>
            Reminder intervals before due date (days) <span className="configuration-help">Comma-separated; leave blank to disable reminders.</span>
            <input value={reminderIntervals} onChange={(event) => setReminderIntervals(event.target.value)} placeholder="7, 1" />
          </label>
          <label>
            Overdue escalation after (days) <span className="configuration-help">Each threshold sends one escalation to assignees and workspace managers.</span>
            <input value={escalationIntervals} onChange={(event) => setEscalationIntervals(event.target.value)} placeholder="3, 7" />
          </label>
          <div className="notification-preferences">
            {[
              ["in_app", "In-app inbox"],
              ["email", `Email${deliveryHealth?.email_configured ? " · configured" : " · SMTP not configured"}`],
              ["teams", `Microsoft Teams${deliveryHealth?.teams_configured ? " · configured" : " · webhook not configured"}`],
            ].map(([channel, label]) => (
              <label className="configuration-checkbox" key={channel}>
                <input type="checkbox" checked={channels.includes(channel)} onChange={(event) => updateChannel(channel, event.target.checked)} />
                {label}
              </label>
            ))}
          </div>
          <p className="configuration-note">SMTP credentials and the Teams webhook are read from server environment variables and are never stored in workspace settings.</p>
          {deliveryHealth && <p className="configuration-note">Delivery queue: {deliveryHealth.pending_deliveries} pending · {deliveryHealth.failed_deliveries} failed.</p>}
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
            <button className="button button-primary" disabled={busy}>{busy ? "Saving..." : "Save configuration"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

const REPORT_OPTIONS = [
  { id: "overview", label: "Overview" },
  { id: "status", label: "Task status" },
  { id: "completion", label: "Completion" },
  { id: "resources", label: "Resource utilization" },
  { id: "risk", label: "Risk" },
  { id: "sla", label: "SLA" },
];

const TASK_REPORT_COLUMNS = [
  { key: "id", label: "Task ID" },
  { key: "title", label: "Title" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "owner", label: "Owner" },
  { key: "assigned_to", label: "Assigned to", render: (value) => value.join("; ") },
  { key: "responsible_person", label: "Responsible" },
  { key: "category", label: "Category" },
  { key: "project", label: "Project" },
  { key: "department", label: "Department" },
  { key: "program", label: "Program" },
  { key: "risk_level", label: "Risk" },
  { key: "risk_category", label: "Risk category" },
  { key: "risk_impact", label: "Impact" },
  { key: "risk_probability", label: "Probability" },
  { key: "risk_owner", label: "Risk owner" },
  { key: "mitigation_plan", label: "Mitigation plan" },
  { key: "start_date", label: "Start date" },
  { key: "due_date", label: "Due date" },
  { key: "estimated_effort_hours", label: "Estimated effort (hours)" },
  { key: "remaining_effort_hours", label: "Remaining effort (hours)" },
  { key: "actual_effort_hours", label: "Actual effort (hours)" },
  { key: "created_at", label: "Created" },
  { key: "completed_at", label: "Completed" },
  { key: "completion_days", label: "Completion days" },
  { key: "delay_days", label: "Delay days" },
  { key: "completed_on_time", label: "Completed on time", render: (value) => value === null ? "" : value ? "Yes" : "No" },
  { key: "overdue", label: "Currently overdue", render: (value) => value ? "Yes" : "No" },
];

function downloadReportCsv(filename, columns, rows) {
  const escapeCsv = (value) => {
    const text = String(value ?? "");
    const safeText = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  };
  const csv = [
    columns.map((column) => escapeCsv(column.label)).join(","),
    ...rows.map((row) =>
      columns.map((column) => escapeCsv(column.render ? column.render(row[column.key]) : row[column.key])).join(","),
    ),
  ].join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function ReportTable({ columns, rows, emptyMessage }) {
  if (rows.length === 0) return <p className="report-empty">{emptyMessage}</p>;
  return (
    <div className="report-table-scroll">
      <table className="report-table">
        <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id ?? row.user_id ?? row.month ?? index}>
              {columns.map((column) => {
                const value = row[column.key];
                return <td key={column.key}>{column.render ? column.render(value, row) : value ?? "—"}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportMetrics({ items }) {
  return (
    <div className="report-metrics">
      {items.map((item) => (
        <article className="report-metric" key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value ?? "—"}</strong>
          {item.note && <small>{item.note}</small>}
        </article>
      ))}
    </div>
  );
}

function ReportBars({ title, items, label }) {
  const maximum = Math.max(1, ...items.map((item) => item.count));
  return (
    <article className="report-card">
      <h3>{title}</h3>
      <div className="report-bars">
        {items.map((item) => (
          <div className="report-bar-row" key={item.label}>
            <span title={item.label}>{item.label}</span>
            <div className="report-bar-track"><i style={{ width: `${(item.count / maximum) * 100}%` }} /></div>
            <strong>{label ? label(item.count) : item.count}</strong>
          </div>
        ))}
      </div>
    </article>
  );
}

function ReportsPanel({ report, loading, error, canManageCapacity, onManageCapacity }) {
  const [activeReport, setActiveReport] = useState("overview");
  const [exportError, setExportError] = useState("");
  const riskTasks = report?.tasks.filter((task) =>
    task.risk_level
    || task.status === "Blocked"
    || task.overdue
    || (
      !["Completed", "Closed", "Cancelled"].includes(task.status)
      && task.due_date >= todayString
      && task.due_date <= dueSoonString
    ),
  ) || [];
  const slaTasks = report?.tasks.filter((task) =>
    task.completed_on_time !== null || task.overdue,
  ) || [];

  function getCurrentExport() {
    if (!report) return null;
    const workloadColumns = [
      { key: "display_name", label: "Team member" },
      { key: "email", label: "Email" },
      { key: "role", label: "Team role" },
      { key: "assigned_tasks", label: "Assigned tasks" },
      { key: "active_tasks", label: "Active tasks" },
      { key: "completed_tasks", label: "Completed tasks" },
      { key: "completion_rate", label: "Completion rate (%)" },
      { key: "workload_share", label: "Active workload share (%)" },
      { key: "weekly_capacity_hours", label: "Weekly capacity (hours)" },
      { key: "planned_effort_hours", label: "Planned (hours)" },
      { key: "actual_effort_hours", label: "Logged this week (hours)" },
      { key: "capacity_utilization_percent", label: "Capacity utilization (%)" },
    ];
    const trendColumns = [
      { key: "month", label: "Month" },
      { key: "created", label: "Created" },
      { key: "completed", label: "Completed" },
    ];
    const riskRows = [
      ...riskTasks.map((task) => ({ record_type: "Task", title: task.title, ...task })),
      ...(report.project_risks || []).map((project) => ({
        record_type: "Project",
        project_id: project.project_id,
        title: project.project,
        project: project.project,
        program: project.program,
        department: project.department,
        risk_level: project.risk_level,
        risk_impact: project.risk_impact,
        risk_probability: project.risk_probability,
        risk_owner: project.risk_owner,
        mitigation_plan: project.mitigation_plan,
      })),
    ];
    const riskColumns = [
      { key: "record_type", label: "Record type" },
      { key: "id", label: "Task ID" },
      { key: "project_id", label: "Project ID" },
      { key: "title", label: "Task / project" },
      { key: "status", label: "Status" },
      { key: "project", label: "Project" },
      { key: "program", label: "Program" },
      { key: "department", label: "Department" },
      { key: "risk_level", label: "Risk" },
      { key: "risk_category", label: "Risk category" },
      { key: "risk_impact", label: "Impact" },
      { key: "risk_probability", label: "Probability" },
      { key: "risk_owner", label: "Risk owner" },
      { key: "mitigation_plan", label: "Mitigation plan" },
    ];
    const exportOptions = {
      overview: { name: "overview", columns: TASK_REPORT_COLUMNS, rows: report.tasks },
      status: { name: "task-status", columns: TASK_REPORT_COLUMNS, rows: report.tasks },
      completion: { name: "completion", columns: trendColumns, rows: report.trend },
      resources: { name: "resource-utilization", columns: workloadColumns, rows: report.workload },
      risk: { name: "risk", columns: riskColumns, rows: riskRows },
      sla: { name: "sla", columns: TASK_REPORT_COLUMNS, rows: slaTasks },
    };
    const current = exportOptions[activeReport];
    return {
      ...current,
      filename: `${report.team_name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-${current.name}`,
    };
  }

  function exportCurrentReport() {
    const current = getCurrentExport();
    if (!current) return;
    setExportError("");
    downloadReportCsv(
      `${current.filename}.csv`,
      current.columns,
      current.rows,
    );
  }

  async function exportExcelReport() {
    const current = getCurrentExport();
    if (!current) return;
    setExportError("");
    try {
      const archive = await createExcelWorkbookArchive(current.columns, current.rows);
      const blob = new Blob([archive], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${current.filename}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (requestError) {
      setExportError(requestError instanceof Error ? requestError.message : "Excel export failed.");
    }
  }

  function renderActiveReport() {
    if (!report) return null;
    const { summary } = report;
    const taskColumns = [
      { key: "id", label: "ID" },
      { key: "title", label: "Task" },
      { key: "status", label: "Status" },
      { key: "priority", label: "Priority" },
      { key: "owner", label: "Owner" },
      { key: "assigned_to", label: "Assigned to", render: (value) => value.join(", ") || "—" },
      { key: "due_date", label: "Due" },
      { key: "project", label: "Project" },
      { key: "department", label: "Department" },
    ];
    const riskTaskColumns = [
      ...taskColumns,
      { key: "risk_level", label: "Risk" },
      { key: "risk_category", label: "Category" },
      { key: "risk_impact", label: "Impact" },
      { key: "risk_probability", label: "Probability" },
      { key: "risk_owner", label: "Risk owner" },
      { key: "mitigation_plan", label: "Mitigation plan" },
    ];
    const trendColumns = [
      { key: "month", label: "Month" },
      { key: "created", label: "Created" },
      { key: "completed", label: "Completed" },
    ];
    if (activeReport === "status") {
      return <ReportTable columns={taskColumns} rows={report.tasks} emptyMessage="No tasks in this workspace." />;
    }
    if (activeReport === "completion") {
      return (
        <>
          <ReportMetrics items={[
            { label: "Average completion", value: summary.average_completion_days === null ? "—" : `${summary.average_completion_days} days`, note: "Planned start to completion" },
            { label: "Average lead time", value: summary.average_lead_time_days === null ? "—" : `${summary.average_lead_time_days} days`, note: "Task creation to completion" },
            { label: "Average cycle time", value: summary.average_cycle_time_days === null ? "—" : `${summary.average_cycle_time_days} days`, note: "First In Progress to completion" },
            { label: "Average delay", value: summary.average_delay_days === null ? "—" : `${summary.average_delay_days} days`, note: "Late completions only" },
          ]} />
          <article className="report-card report-trend">
            <h3>Six-month activity</h3>
            <ReportTable columns={trendColumns} rows={report.trend} emptyMessage="No activity to show." />
          </article>
        </>
      );
    }
    if (activeReport === "resources") {
      const workloadColumns = [
        { key: "display_name", label: "Team member" },
        { key: "email", label: "Email" },
        { key: "role", label: "Team role" },
        { key: "assigned_tasks", label: "Assigned" },
        { key: "active_tasks", label: "Active" },
        { key: "completed_tasks", label: "Completed" },
        { key: "completion_rate", label: "Completion rate", render: (value) => `${value}%` },
        { key: "workload_share", label: "Workload share", render: (value) => `${value}%` },
        { key: "weekly_capacity_hours", label: "Capacity (h)" },
        { key: "planned_effort_hours", label: "Planned (h)" },
        { key: "actual_effort_hours", label: "Logged this week (h)" },
        { key: "capacity_utilization_percent", label: "Utilization", render: (value) => `${value}%` },
        { key: "overloaded", label: "Overload", render: (value) => value ? "Over capacity" : "Within capacity" },
      ];
      return (
        <>
          {canManageCapacity && <div className="report-actions"><button type="button" className="button button-outline" onClick={onManageCapacity}>Configure member capacity</button></div>}
          <ReportTable columns={workloadColumns} rows={report.workload} emptyMessage="No workspace members to report." />
        </>
      );
    }
    if (activeReport === "risk") {
      return (
        <>
          <ReportBars title="Tasks by risk level" items={report.by_risk} />
          <h3 className="report-subheading">Project risk register</h3>
          <ReportTable
            columns={[
              { key: "project", label: "Project" },
              { key: "program", label: "Program" },
              { key: "department", label: "Department" },
              { key: "risk_level", label: "Risk" },
              { key: "risk_impact", label: "Impact" },
              { key: "risk_probability", label: "Probability" },
              { key: "risk_owner", label: "Risk owner" },
              { key: "mitigation_plan", label: "Mitigation plan" },
            ]}
            rows={report.project_risks}
            emptyMessage="No project risks have been recorded."
          />
          <ReportTable columns={riskTaskColumns} rows={riskTasks} emptyMessage="No risk-rated, blocked, or overdue tasks." />
        </>
      );
    }
    if (activeReport === "sla") {
      return (
        <>
          <ReportMetrics items={[
            { label: "On-time completion", value: summary.on_time_completion_rate === null ? "—" : `${summary.on_time_completion_rate}%`, note: "Of tasks with a recorded completion" },
            { label: "Completed on time", value: summary.completed_on_time },
            { label: "Completed late", value: summary.completed_late },
            { label: "Currently overdue", value: summary.overdue_tasks },
          ]} />
          <ReportTable
            columns={[
              ...taskColumns,
              { key: "completed_at", label: "Completed" },
              { key: "delay_days", label: "Delay (days)" },
              { key: "completed_on_time", label: "On time", render: (value) => value === null ? "—" : value ? "Yes" : "No" },
              { key: "overdue", label: "Overdue", render: (value) => value ? "Yes" : "No" },
            ]}
            rows={slaTasks}
            emptyMessage="No completed or overdue tasks to report."
          />
        </>
      );
    }
    return (
      <>
        <ReportMetrics items={[
          { label: "Total tasks", value: summary.total_tasks },
          { label: "Open", value: summary.open_tasks },
          { label: "Completed", value: summary.completed_tasks },
          { label: "Overdue", value: summary.overdue_tasks },
          { label: "Blocked", value: summary.blocked_tasks },
          { label: "Reopened", value: summary.reopened_tasks },
          { label: "Due in 7 days", value: summary.due_soon_tasks },
          { label: "On-time completion", value: summary.on_time_completion_rate === null ? "—" : `${summary.on_time_completion_rate}%` },
        ]} />
        <div className="report-chart-grid">
          <ReportBars title="Tasks by status" items={report.by_status} />
          <ReportBars title="Tasks by priority" items={report.by_priority} />
          <ReportBars title="Tasks by risk" items={report.by_risk} />
          <ReportBars
            title="Tasks by workspace"
            items={report.teams_by_task_count.map((item) => ({ label: item.team_name, count: item.task_count }))}
          />
        </div>
        <article className="report-card report-trend">
          <h3>Six-month activity</h3>
          <ReportTable columns={trendColumns} rows={report.trend} emptyMessage="No activity to show." />
        </article>
      </>
    );
  }

  return (
    <section id="reports" className="section-wrap report-section">
      <div className="section-title">
        <div><span className="section-kicker">MEASURE WHAT MATTERS</span><h2>Reports · {report?.team_name || "Workspace"}</h2></div>
        <div className="report-actions">
          <button type="button" className="button button-outline" disabled={!report} onClick={exportExcelReport}><Download size={14} /> Export Excel</button>
          <button type="button" className="button button-outline" disabled={!report} onClick={exportCurrentReport}><Download size={14} /> Export CSV</button>
          <button type="button" className="button button-outline" disabled={!report} onClick={() => window.print()}><Printer size={14} /> Print / Save PDF</button>
        </div>
      </div>
      <div className="report-panel">
        <nav className="report-tabs" aria-label="Standard reports">
          {REPORT_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.id}
              className={activeReport === option.id ? "active" : ""}
              onClick={() => setActiveReport(option.id)}
            >
              {option.label}
            </button>
          ))}
        </nav>
        {loading ? <div className="loading-panel"><LoaderCircle className="spin" size={18} /> Preparing workspace reports...</div> : null}
        {!loading && error ? <p className="report-error" role="alert">{error}</p> : null}
        {exportError && <p className="report-error" role="alert">{exportError}</p>}
        {!loading && !error && report && <div className="report-content">{renderActiveReport()}</div>}
        <p className="report-note">Capacity utilization compares assigned remaining effort with configured weekly capacity; logged effort reflects the last seven days. SLA currently uses the task due date.</p>
      </div>
    </section>
  );
}

function NotificationCenter({ notifications, open, onToggle, onMarkRead, onMarkAllRead, error }) {
  const unreadCount = notifications.filter((notification) => !notification.read_at).length;
  return (
    <div className="notification-center">
      <button
        type="button"
        className="icon-button notification-trigger"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={open}
        onClick={onToggle}
      >
        <Bell size={16} />
        {unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {open && (
        <section className="notification-panel" aria-label="Notifications">
          <div className="notification-heading">
            <div><strong>Notifications</strong><span>{unreadCount} unread</span></div>
            {unreadCount > 0 && <button type="button" className="text-button" onClick={onMarkAllRead}>Mark all read</button>}
          </div>
          {error && <p className="notification-error" role="alert">{error}</p>}
          <div className="notification-list">
            {notifications.map((notification) => (
              <button
                type="button"
                className={`notification-item${notification.read_at ? "" : " notification-unread"}`}
                key={notification.id}
                onClick={() => onMarkRead(notification)}
              >
                <span className="notification-dot" />
                <span><strong>{NOTIFICATION_EVENT_LABELS[notification.event] || "Workspace update"}</strong><span>{notification.message}</span><time>{new Date(notification.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time></span>
              </button>
            ))}
            {notifications.length === 0 && <p className="notification-empty">You’re all caught up.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

const VIEWS = {
  overview: { label: "Overview", icon: LayoutGrid },
  tasks: { label: "Tasks", icon: CheckCircle2 },
  board: { label: "Board", icon: Columns3 },
  timeline: { label: "Timeline", icon: CalendarDays },
  projects: { label: "Projects", icon: Target },
  capacity: { label: "Capacity", icon: Clock3 },
  reports: { label: "Reports", icon: Download },
};

function parseRoute(hash = window.location.hash) {
  const [path, search = ""] = hash.replace(/^#\/?/, "").split("?");
  return {
    view: VIEWS[path] ? path : "overview",
    params: Object.fromEntries(new URLSearchParams(search)),
    key: hash,
  };
}

function Dashboard({ user, onSignOut }) {
  const [route, setRoute] = useState(() => parseRoute());
  const [summary, setSummary] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [teams, setTeams] = useState([]);
  const [currentTeam, setCurrentTeam] = useState(null);
  const currentTeamId = useRef(null);
  currentTeamId.current = currentTeam?.id;
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [capacities, setCapacities] = useState([]);
  const [projectResources, setProjectResources] = useState([]);
  const [metadataTeamId, setMetadataTeamId] = useState(null);
  const [metadataError, setMetadataError] = useState("");
  const metadataRequest = useRef(0);
  const [configuration, setConfiguration] = useState(DEFAULT_CONFIGURATION);
  const [configurationError, setConfigurationError] = useState("");
  const [configurationModalOpen, setConfigurationModalOpen] = useState(false);
  const [planningRevision, setPlanningRevision] = useState(0);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState([]);
  const [deliveryHealth, setDeliveryHealth] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationError, setNotificationError] = useState("");
  const [modalTask, setModalTask] = useState(undefined);
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onHashChange = () => setRoute(parseRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  function navigate(view, params = {}) {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== "" && value !== undefined)).toString();
    window.location.hash = `${view}${query ? `?${query}` : ""}`;
    window.scrollTo({ top: 0 });
  }

  function refreshTasks() {
    setRefreshKey((value) => value + 1);
  }

  async function loadTeams() {
    try {
      const availableTeams = await api.teams();
      setTeams(availableTeams);
      const preferredTeamId = Number(localStorage.getItem("daymark-team-id"));
      setCurrentTeam(
        availableTeams.find((team) => team.id === preferredTeamId) || availableTeams[0] || null,
      );
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function loadTasks(teamId = currentTeam?.id) {
    if (!teamId) return;
    refreshTasks();
    try {
      setMembers(await api.teamMembers(teamId));
      setError("");
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  useEffect(() => {
    if (!currentTeam) return undefined;
    let active = true;
    Promise.all([
      api.taskSummary(currentTeam.id, { scope: "open" }),
      api.taskSummary(currentTeam.id, { scope: "open", mine: "true" }),
    ])
      .then(([team, mine]) => { if (active) setSummary({ team, mine }); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [currentTeam?.id, refreshKey]);

  async function loadWorkspaceMetadata(teamId = currentTeam?.id, role = currentTeam?.role, reportRefreshFailure = false) {
    if (!teamId) return;
    const requestId = ++metadataRequest.current;
    try {
      const [nextProjects, nextDepartments, nextCapacity, nextResources] = await Promise.all([
        api.projects(teamId),
        api.departments(teamId),
        api.teamCapacity(teamId),
        api.projectResources(teamId),
      ]);
      if (currentTeamId.current === teamId && metadataRequest.current === requestId) {
        setProjects(nextProjects);
        setDepartments(nextDepartments);
        setCapacities(nextCapacity);
        setProjectResources(nextResources);
        setMetadataTeamId(teamId);
        setMetadataError("");
      }
    } catch (requestError) {
      if (currentTeamId.current === teamId && metadataRequest.current === requestId) {
        setMetadataError(requestError.message);
        setError(requestError.message);
      }
      if (reportRefreshFailure) throw new Error(`Change saved, but workspace data could not be refreshed: ${requestError.message}`);
      return;
    }
    if (role === "Administrator") {
      try {
        const health = await api.notificationHealth(teamId);
        if (currentTeamId.current === teamId && metadataRequest.current === requestId) setDeliveryHealth(health);
      } catch (requestError) {
        if (currentTeamId.current === teamId && metadataRequest.current === requestId) setError(requestError.message);
      }
    } else if (currentTeamId.current === teamId && metadataRequest.current === requestId) {
      setDeliveryHealth(null);
    }
  }

  async function refreshReport(teamId = currentTeam?.id) {
    if (!teamId) return;
    try {
      const nextReport = await api.report(teamId);
      if (currentTeam?.id === teamId) {
        setReport(nextReport);
        setReportError("");
      }
    } catch (requestError) {
      if (currentTeam?.id === teamId) setReportError(requestError.message);
    }
  }

  async function refreshNotifications(teamId = currentTeam?.id) {
    if (!teamId) return;
    try {
      const items = await api.notifications(teamId);
      if (currentTeam?.id === teamId) {
        setNotifications(items);
        setNotificationError("");
      }
    } catch (requestError) {
      if (currentTeam?.id === teamId) setNotificationError(requestError.message);
    }
  }

  useEffect(() => { loadTeams(); }, []);

  useEffect(() => {
    if (!currentTeam) return;
    let active = true;
    localStorage.setItem("daymark-team-id", String(currentTeam.id));
    setSummary(null);
    setMembers([]);
    setProjects([]);
    setDepartments([]);
    setCapacities([]);
    setProjectResources([]);
    setMetadataTeamId(null);
    setMetadataError("");
    api.teamMembers(currentTeam.id)
      .then((nextMembers) => { if (active) setMembers(nextMembers); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    setConfiguration(DEFAULT_CONFIGURATION);
    setConfigurationError("");
    setNotifications([]);
    setNotificationError("");
    setNotificationsOpen(false);
    api.configuration(currentTeam.id)
      .then((nextConfiguration) => { if (active) setConfiguration(nextConfiguration); })
      .catch((requestError) => { if (active) setConfigurationError(requestError.message); });
    loadWorkspaceMetadata(currentTeam.id, currentTeam.role);
    api.notifications(currentTeam.id)
      .then((items) => { if (active) setNotifications(items); })
      .catch((requestError) => { if (active) setNotificationError(requestError.message); });
    setReport(null);
    setReportLoading(true);
    setReportError("");
    api.report(currentTeam.id)
      .then((nextReport) => { if (active) setReport(nextReport); })
      .catch((requestError) => { if (active) setReportError(requestError.message); })
      .finally(() => { if (active) setReportLoading(false); });
    return () => { active = false; };
  }, [currentTeam?.id]);

  async function saveTask(payload) {
    if (modalTask) await api.updateTask(modalTask.id, payload);
    else await api.createTask(currentTeam.id, payload);
    setModalTask(undefined);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
    await refreshNotifications(currentTeam.id);
    await loadWorkspaceMetadata(currentTeam.id);
  }

  async function refreshAfterTaskActivity() {
    const taskId = modalTask?.id;
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
    await refreshNotifications(currentTeam.id);
    if (!taskId) return;
    try {
      const fresh = await api.task(taskId);
      // Only refresh if the same task is still open; the user may have closed or switched it meanwhile.
      setModalTask((current) => (current?.id === fresh.id ? fresh : current));
    } catch {
      // The task may have been deleted; the list refresh above already reflects that.
    }
  }

  async function toggleTask(task) {
    try {
      const nextStatus = ["Completed", "Closed", "Cancelled"].includes(task.status) ? "Open" : "Completed";
      await api.updateTask(task.id, { status: nextStatus });
      refreshTasks();
      await refreshReport(currentTeam.id);
      await refreshNotifications(currentTeam.id);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function moveBoardTask(task, status) {
    await api.updateTask(task.id, { status });
    refreshTasks();
    await refreshReport(currentTeam.id);
    await refreshNotifications(currentTeam.id);
  }

  async function deleteTask(task) {
    if (!window.confirm(`Delete "${task.title}"? This can't be undone.`)) return;
    try {
      await api.deleteTask(task.id);
      refreshTasks();
      await refreshReport(currentTeam.id);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function createTeam(name) {
    const newTeam = await api.createTeam({ name });
    const availableTeams = await api.teams();
    setTeams(availableTeams);
    setCurrentTeam(availableTeams.find((team) => team.id === newTeam.id) || newTeam);
  }

  async function addTeamMember(payload) {
    await api.addTeamMember(currentTeam.id, payload);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
    await loadWorkspaceMetadata(currentTeam.id);
    const availableTeams = await api.teams();
    setTeams(availableTeams);
    setCurrentTeam(availableTeams.find((team) => team.id === currentTeam.id) || currentTeam);
  }

  async function updateTeamMemberRole(memberId, role) {
    await api.updateTeamMember(currentTeam.id, memberId, { role });
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function removeTeamMember(memberId) {
    await api.removeTeamMember(currentTeam.id, memberId);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
    await loadWorkspaceMetadata(currentTeam.id);
    const availableTeams = await api.teams();
    setTeams(availableTeams);
  }

  async function saveConfiguration(nextConfiguration) {
    const savedConfiguration = await api.updateConfiguration(currentTeam.id, nextConfiguration);
    setConfiguration(savedConfiguration);
    setConfigurationError("");
    await loadTasks(currentTeam.id);
  }

  async function createDepartment(name) {
    await api.createDepartment(currentTeam.id, { name });
    await loadWorkspaceMetadata(currentTeam.id);
  }

  async function renameDepartment(departmentId, name) {
    await api.renameDepartment(departmentId, { name });
    await loadWorkspaceMetadata(currentTeam.id);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function deleteDepartment(departmentId) {
    await api.deleteDepartment(departmentId);
    await loadWorkspaceMetadata(currentTeam.id);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function saveProject(projectId, payload) {
    if (projectId) await api.updateProject(projectId, payload);
    else await api.createProject(currentTeam.id, payload);
    await loadWorkspaceMetadata(currentTeam.id);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function deleteProject(projectId) {
    await api.deleteProject(projectId);
    await loadWorkspaceMetadata(currentTeam.id);
    await loadTasks(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function saveProjectResource(projectId, userId, weeklyHours) {
    await api.saveProjectResource(projectId, userId, { weekly_hours: weeklyHours });
    await loadWorkspaceMetadata(currentTeam.id, currentTeam.role, true);
  }

  async function deleteProjectResource(projectId, userId) {
    await api.deleteProjectResource(projectId, userId);
    await loadWorkspaceMetadata(currentTeam.id, currentTeam.role, true);
  }

  async function saveMemberCapacity(memberId, weeklyCapacity) {
    await api.updateMemberCapacity(currentTeam.id, memberId, {
      weekly_capacity_hours: weeklyCapacity,
    });
    await loadWorkspaceMetadata(currentTeam.id);
    await refreshReport(currentTeam.id);
  }

  async function showAuditTrail() {
    try {
      setAuditEntries(await api.teamAudit(currentTeam.id));
      setAuditModalOpen(true);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function markNotificationRead(notification) {
    try {
      if (!notification.read_at) {
        await api.markNotificationRead(notification.id);
        setNotifications((current) => current.map((item) => item.id === notification.id
          ? { ...item, read_at: new Date().toISOString() }
          : item));
      }
      setNotificationsOpen(false);
      if (notification.task_id) await openTaskById(notification.task_id);
      setNotificationError("");
    } catch (requestError) {
      setNotificationError(requestError.message);
    }
  }

  async function openTaskById(taskId) {
    try {
      setModalTask(await api.task(taskId));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function markAllNotificationsRead() {
    try {
      await api.markAllNotificationsRead(currentTeam.id);
      const readAt = new Date().toISOString();
      setNotifications((current) => current.map((item) => ({ ...item, read_at: item.read_at || readAt })));
      setNotificationError("");
    } catch (requestError) {
      setNotificationError(requestError.message);
    }
  }

  function canEditTask(task) {
    return userCanEditTask(task, user.id, currentTeam?.role);
  }

  function canToggleTask(task) {
    const targetStatus = ["Completed", "Closed", "Cancelled"].includes(task.status)
      ? "Open"
      : "Completed";
    return canEditTask(task) && task.allowed_statuses.includes(targetStatus);
  }

  function canDeleteTask(task) {
    return Boolean(currentTeam && (
      ["Administrator", "Manager"].includes(currentTeam.role)
      || task.created_by === user.id
    ));
  }

  const firstName = user.display_name?.split(" ")[0] || user.email.split("@")[0];
  const greeting = today.getHours() < 12 ? "Good morning" : today.getHours() < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Daymark home">
          <span className="brand-mark"><Command size={17} strokeWidth={2.5} /></span><span>daymark</span>
        </a>
        <div className="side-workspace">
          <span className="workspace-avatar">{firstName.slice(0, 1).toUpperCase()}</span>
          <span className="workspace-copy">
            <select
              className="workspace-picker"
              value={currentTeam?.id || ""}
              onChange={(event) => {
                const nextTeam = teams.find((team) => team.id === Number(event.target.value));
                if (nextTeam) setCurrentTeam(nextTeam);
              }}
              aria-label="Select workspace"
            >
              {teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
            </select>
            <small>{currentTeam?.role || "Loading"}</small>
          </span>
          <button className="workspace-manage" onClick={() => setTeamModalOpen(true)} title="Manage workspace" aria-label="Manage workspace"><Users size={14} /></button>
        </div>
        <nav className="side-nav">
          <span className="nav-section">WORKSPACE</span>
          {Object.entries(VIEWS).filter(([key]) => key !== "projects" || ["Administrator", "Manager"].includes(currentTeam?.role)).map(([key, item]) => {
            const Icon = item.icon;
            return (
              <a key={key} className={`nav-item ${route.view === key ? "active" : ""}`} href={`#${key}`} aria-current={route.view === key ? "page" : undefined}>
                <Icon size={16} /> {item.label}
                {key === "tasks" && summary && <span className="nav-count" title="Open tasks assigned to you">{summary.mine.scopes.open}</span>}
              </a>
            );
          })}
          {currentTeam?.role === "Administrator" && <button type="button" className="nav-item" onClick={() => setConfigurationModalOpen(true)}><Settings size={16} /> Configuration</button>}
          {currentTeam?.role === "Administrator" && <button type="button" className="nav-item" onClick={showAuditTrail}><ListFilter size={16} /> Audit trail</button>}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note"><span className="note-icon"><Sparkles size={14} /></span><p><strong>Small steps add up.</strong><br />Make room for what matters today.</p></div>
          <button className="profile-button" onClick={onSignOut}>
            <span className="profile-avatar">{firstName.slice(0, 1).toUpperCase()}</span>
            <span className="profile-copy"><strong>{user.display_name || firstName}</strong><small>{user.email}</small></span>
            <LogOut size={15} />
          </button>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumbs"><span>{currentTeam?.name || "Workspace"}</span><span>/</span><strong>{VIEWS[route.view].label}</strong></div>
          <div className="topbar-right">
            <NotificationCenter
              notifications={notifications}
              open={notificationsOpen}
              onToggle={() => setNotificationsOpen((value) => !value)}
              onMarkRead={markNotificationRead}
              onMarkAllRead={markAllNotificationsRead}
              error={notificationError}
            />
            <span className="online-indicator"><i /> All changes saved</span>
            <span className="topbar-divider" />
            <span className="topbar-date">{today.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" })}</span>
            <button className="topbar-avatar" title={user.email}>{firstName.slice(0, 1).toUpperCase()}</button>
          </div>
        </header>
        <div className={`page-content page-${route.view}`}>
          {route.view === "overview" ? (
            <section className="welcome-row">
              <div><span className="eyebrow welcome-eyebrow">{greeting.toUpperCase()} <span className="sunmark">✳</span></span><h1>Good to see you, {firstName}<span className="wave">.</span></h1><p>Here’s what needs you today in {currentTeam?.name || "your workspace"}.</p></div>
              <button className="button button-primary add-task-button" onClick={() => setModalTask(null)} disabled={!currentTeam || currentTeam.role === "Reader"}><Plus size={17} /> New task</button>
            </section>
          ) : (
            <section className="page-heading">
              <h1>{VIEWS[route.view].label}</h1>
              {!["reports", "projects", "capacity"].includes(route.view) && <button className="button button-primary" onClick={() => setModalTask(null)} disabled={!currentTeam || currentTeam.role === "Reader"}><Plus size={16} /> New task</button>}
            </section>
          )}
          {error && <div className="app-error" role="alert"><span>{error}</span><button onClick={() => setError("")}><X size={15} /></button></div>}
          {configurationError && <div className="app-error" role="alert"><span>Workspace settings: {configurationError}</span><button onClick={() => setConfigurationError("")}><X size={15} /></button></div>}
          {currentTeam && route.view === "overview" && (
            <OverviewView teamId={currentTeam.id} summary={summary} refreshKey={refreshKey} onOpenTask={setModalTask} onOpenTaskId={openTaskById} navigate={navigate} />
          )}
          {currentTeam && route.view === "tasks" && (
            <TasksView
              key={`${currentTeam.id}:${route.key}`}
              teamId={currentTeam.id}
              initialParams={route.params}
              members={members}
              projects={projects}
              departments={departments}
              configuration={configuration}
              refreshKey={refreshKey}
              rowProps={{ onEdit: setModalTask, onDelete: deleteTask, onToggle: toggleTask, canToggleTask, canDeleteTask }}
            />
          )}
          {currentTeam && route.view === "timeline" && (
            <TimelineView key={currentTeam.id} teamId={currentTeam.id} refreshKey={refreshKey} onEdit={setModalTask} />
          )}
          {currentTeam && route.view === "board" && (
            <BoardView key={currentTeam.id} teamId={currentTeam.id} projects={projects} configuration={configuration} refreshKey={refreshKey} onEdit={setModalTask} canEditTask={canEditTask} onMove={moveBoardTask} />
          )}
          {currentTeam && route.view === "projects" && (["Administrator", "Manager"].includes(currentTeam.role)
            ? metadataTeamId === currentTeam.id
              ? <ProjectsView key={currentTeam.id} teamId={currentTeam.id} projects={projects} departments={departments} members={members} capacities={capacities} resources={projectResources} configuration={configuration} metadataError={metadataError} onRefresh={() => loadWorkspaceMetadata(currentTeam.id)} onCreateDepartment={createDepartment} onRenameDepartment={renameDepartment} onDeleteDepartment={deleteDepartment} onSaveProject={saveProject} onDeleteProject={deleteProject} onSaveResource={saveProjectResource} onDeleteResource={deleteProjectResource} />
              : metadataError ? <div className="app-error" role="alert"><span>Could not load projects and departments: {metadataError}</span><button type="button" onClick={() => loadWorkspaceMetadata(currentTeam.id)}>Retry</button></div> : <p>Loading projects and departments…</p>
            : <p>Only workspace administrators and managers can manage projects and departments.</p>)}
          {route.view === "reports" && (
            <ReportsPanel report={report} loading={reportLoading} error={reportError} canManageCapacity={["Administrator", "Manager"].includes(currentTeam?.role)} onManageCapacity={() => navigate("capacity")} />
          )}
          {currentTeam && route.view === "capacity" && <div key={currentTeam.id}>
            {["Administrator", "Manager"].includes(currentTeam.role) && metadataTeamId === currentTeam.id && <>
              <WorkspaceCapacity capacities={capacities} resources={projectResources} onSave={saveMemberCapacity} />
              <SpendingPlanning teamId={currentTeam.id} members={members} projects={projects} revision={planningRevision + refreshKey} />
            </>}
            {metadataError && <p className="form-error" role="alert">{metadataError}</p>}
            <TimeManagement teamId={currentTeam.id} members={members} userId={user.id} role={currentTeam.role} onChanged={() => { setPlanningRevision((value) => value + 1); loadWorkspaceMetadata(currentTeam.id); loadTasks(currentTeam.id); refreshReport(currentTeam.id); }} />
          </div>}
          <footer className="page-footer"><span>One thing at a time.</span><span>DAYMARK <span className="footer-spark">✳</span></span></footer>
        </div>
      </main>
      {modalTask !== undefined && currentTeam && <TaskModal key={modalTask?.id || "new"} task={modalTask} members={members} projects={projects} departments={departments} user={user} configuration={configuration} canAssign={["Administrator", "Manager"].includes(currentTeam.role)} canApprove={["Administrator", "Manager"].includes(currentTeam.role)} canEdit={modalTask ? canEditTask(modalTask) : currentTeam.role !== "Reader"} onClose={() => setModalTask(undefined)} onSave={saveTask} onActivity={refreshAfterTaskActivity} />}
      {teamModalOpen && currentTeam && <TeamModal team={currentTeam} members={members} currentUserId={user.id} canManageMembers={currentTeam.role === "Administrator"} onClose={() => setTeamModalOpen(false)} onCreate={createTeam} onAdd={addTeamMember} onUpdateRole={updateTeamMemberRole} onRemove={removeTeamMember} />}
      {configurationModalOpen && currentTeam?.role === "Administrator" && <WorkspaceConfigurationModal configuration={configuration} deliveryHealth={deliveryHealth} onClose={() => setConfigurationModalOpen(false)} onSave={saveConfiguration} />}
      {auditModalOpen && <AuditModal entries={auditEntries} onClose={() => setAuditModalOpen(false)} />}
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(getStoredUser);

  useEffect(() => {
    const signOut = () => setUser(null);
    window.addEventListener("daymark:unauthorized", signOut);
    return () => window.removeEventListener("daymark:unauthorized", signOut);
  }, []);

  async function signOut() {
    localStorage.removeItem("daymark-token");
    localStorage.removeItem("daymark-user");
    setUser(null);
  }

  useEffect(() => {
    if (!localStorage.getItem("daymark-token")) return;
    api.me()
      .then((currentUser) => {
        localStorage.setItem("daymark-user", JSON.stringify(currentUser));
        setUser(currentUser);
      })
      .catch(() => setUser(null));
  }, []);

  return user ? <Dashboard user={user} onSignOut={signOut} /> : <AuthScreen onAuthenticated={setUser} />;
}
