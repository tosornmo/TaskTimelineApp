const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const CLOSED_STATUSES = new Set(["Completed", "Closed", "Cancelled"]);

export const TASK_SCOPES = [
  { key: "open", label: "Open" },
  { key: "overdue", label: "Overdue" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];

export const TASK_SORTS = [
  { key: "due", label: "Due date" },
  { key: "-due", label: "Due date (latest)" },
  { key: "priority", label: "Priority" },
  { key: "updated", label: "Recently updated" },
  { key: "title", label: "Title" },
];

export const TIMELINE_RANGES = [
  { key: "2w", label: "2 weeks" },
  { key: "4w", label: "4 weeks" },
  { key: "quarter", label: "Quarter" },
];

export function parseDate(value) {
  if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const [year, month, day] = String(value).slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function toDateString(date) {
  const value = parseDate(date);
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

export function addDays(date, days) {
  const value = parseDate(date);
  value.setDate(value.getDate() + days);
  return value;
}

export function daysBetween(from, to) {
  return Math.round((parseDate(to) - parseDate(from)) / DAY_MS);
}

export function startOfWeek(date) {
  const value = parseDate(date);
  return addDays(value, -((value.getDay() + 6) % 7));
}

// Mirrors the backend: "this week" runs from today through Sunday.
export function weekBoundaries(today) {
  const weekEnd = addDays(startOfWeek(today), 6);
  return {
    today: toDateString(today),
    weekEnd: toDateString(weekEnd),
    nextWeekEnd: toDateString(addDays(weekEnd, 7)),
  };
}

export function dueBuckets(today) {
  const bounds = weekBoundaries(today);
  return [
    { key: "overdue", label: "Overdue", due_from: "", due_to: toDateString(addDays(bounds.today, -1)) },
    { key: "this_week", label: "This week", due_from: bounds.today, due_to: bounds.weekEnd },
    {
      key: "next_week",
      label: "Next week",
      due_from: toDateString(addDays(bounds.weekEnd, 1)),
      due_to: bounds.nextWeekEnd,
    },
    { key: "later", label: "Later", due_from: toDateString(addDays(bounds.nextWeekEnd, 1)), due_to: "" },
  ];
}

// Intersects two inclusive YYYY-MM-DD ranges where "" means unbounded; returns null when empty.
export function intersectRange(a, b) {
  const from = [a.due_from, b.due_from].filter(Boolean).sort().pop() || "";
  const to = [a.due_to, b.due_to].filter(Boolean).sort()[0] || "";
  if (from && to && from > to) return null;
  return { due_from: from, due_to: to };
}

export function formatDay(date) {
  const value = parseDate(date);
  return `${value.getDate()} ${MONTHS[value.getMonth()]}`;
}

export function timelineWindow(anchor, range) {
  const start = startOfWeek(anchor);
  const columns = [];
  if (range === "quarter") {
    for (let week = 0; week < 13; week += 1) {
      const columnStart = addDays(start, week * 7);
      columns.push({
        key: toDateString(columnStart),
        start: toDateString(columnStart),
        end: toDateString(addDays(columnStart, 6)),
        label: formatDay(columnStart),
        sublabel: `W${isoWeek(columnStart)}`,
        weekend: false,
      });
    }
  } else {
    const days = range === "2w" ? 14 : 28;
    for (let offset = 0; offset < days; offset += 1) {
      const day = addDays(start, offset);
      columns.push({
        key: toDateString(day),
        start: toDateString(day),
        end: toDateString(day),
        label: String(day.getDate()),
        sublabel: WEEKDAYS[day.getDay()].slice(0, 2),
        weekend: day.getDay() === 0 || day.getDay() === 6,
      });
    }
  }
  const end = columns[columns.length - 1].end;
  return { start: toDateString(start), end, columns, totalDays: daysBetween(start, end) + 1 };
}

export function shiftAnchor(anchor, range, direction) {
  const step = range === "2w" ? 14 : range === "4w" ? 28 : 91;
  return toDateString(addDays(anchor, step * direction));
}

export function isoWeek(date) {
  const value = parseDate(date);
  const thursday = addDays(value, 3 - ((value.getDay() + 6) % 7));
  return 1 + Math.floor(daysBetween(new Date(thursday.getFullYear(), 0, 1), thursday) / 7);
}

// Returns bar placement as percentages of the window, clipped to its edges.
export function barPlacement(task, window) {
  const taskStart = task.start_date || task.due_date;
  if (!taskStart || !task.due_date) return null;
  const from = taskStart > window.start ? taskStart : window.start;
  const to = task.due_date < window.end ? task.due_date : window.end;
  if (from > to) return null;
  const offset = daysBetween(window.start, from);
  const length = daysBetween(from, to) + 1;
  return {
    left: (offset / window.totalDays) * 100,
    width: (length / window.totalDays) * 100,
    clippedStart: taskStart < window.start,
    clippedEnd: task.due_date > window.end,
  };
}

export function groupByProject(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const key = task.project || "";
    if (!groups.has(key)) groups.set(key, { key: key || "__none__", label: key || "No project", tasks: [] });
    groups.get(key).tasks.push(task);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.key === "__none__") return 1;
    if (b.key === "__none__") return -1;
    return a.label.localeCompare(b.label);
  });
}

export function relativeDue(task, today) {
  if (!task.due_date) return { label: "No due date", tone: "muted" };
  const closed = CLOSED_STATUSES.has(task.status);
  const diff = daysBetween(today, task.due_date);
  if (closed) return { label: formatDay(task.due_date), tone: "muted" };
  if (diff < 0) return { label: `${-diff}d overdue`, tone: "danger" };
  if (diff === 0) return { label: "Today", tone: "warning" };
  if (diff === 1) return { label: "Tomorrow", tone: "warning" };
  if (diff < 7) return { label: `In ${diff}d`, tone: "default" };
  return { label: formatDay(task.due_date), tone: "default" };
}

export function initials(name) {
  const parts = String(name || "").trim().split(/[\s.@]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[1][0] : "")).toUpperCase();
}

export function taskOwner(task) {
  const owner = (task.assignments || []).find((assignment) => assignment.role === "Owner");
  return owner?.display_name || task.responsible_person || "";
}

export function canEditTask(task, userId, teamRole) {
  if (!teamRole || teamRole === "Reader") return false;
  return ["Administrator", "Manager"].includes(teamRole)
    || task.created_by === userId
    || task.assignments.some((assignment) => assignment.user_id === userId);
}

export function canMoveTask(task, targetStatus, canEdit) {
  return canEdit && targetStatus !== task.status && task.allowed_statuses.includes(targetStatus);
}

export function activeFilterCount(filters, keys) {
  return keys.filter((key) => filters[key] !== "" && filters[key] !== undefined && filters[key] !== null).length;
}
