import assert from "node:assert/strict";
import { test } from "node:test";

import {
  barPlacement,
  canEditTask,
  canMoveTask,
  dueBuckets,
  groupByProject,
  intersectRange,
  isoWeek,
  relativeDue,
  shiftAnchor,
  taskOwner,
  timelineWindow,
  weekBoundaries,
} from "../src/taskViewModel.js";

test("week boundaries run through Sunday, matching the backend", () => {
  assert.deepEqual(weekBoundaries("2026-12-09"), {
    today: "2026-12-09",
    weekEnd: "2026-12-13",
    nextWeekEnd: "2026-12-20",
  });
  assert.equal(weekBoundaries("2026-12-13").weekEnd, "2026-12-13");
});

test("due buckets are contiguous and non-overlapping", () => {
  const buckets = dueBuckets("2026-12-09");
  assert.deepEqual(
    buckets.map(({ key, due_from, due_to }) => [key, due_from, due_to]),
    [
      ["overdue", "", "2026-12-08"],
      ["this_week", "2026-12-09", "2026-12-13"],
      ["next_week", "2026-12-14", "2026-12-20"],
      ["later", "2026-12-21", ""],
    ],
  );
});

test("range intersection respects unbounded edges and detects empty ranges", () => {
  assert.deepEqual(
    intersectRange({ due_from: "", due_to: "2026-12-08" }, { due_from: "2026-12-01", due_to: "" }),
    { due_from: "2026-12-01", due_to: "2026-12-08" },
  );
  assert.equal(
    intersectRange({ due_from: "2026-12-14", due_to: "2026-12-20" }, { due_from: "", due_to: "2026-12-10" }),
    null,
  );
});

test("timeline windows render one column per day or per week", () => {
  const twoWeeks = timelineWindow("2026-12-09", "2w");
  assert.equal(twoWeeks.start, "2026-12-07");
  assert.equal(twoWeeks.end, "2026-12-20");
  assert.equal(twoWeeks.columns.length, 14);
  assert.equal(twoWeeks.columns.filter((column) => column.weekend).length, 4);

  const quarter = timelineWindow("2026-12-09", "quarter");
  assert.equal(quarter.columns.length, 13);
  assert.equal(quarter.totalDays, 91);
  assert.equal(shiftAnchor("2026-12-09", "4w", -1), "2026-11-11");
});

test("bars are clipped to the visible window", () => {
  const window = timelineWindow("2026-12-09", "2w");
  assert.deepEqual(barPlacement({ start_date: "2026-12-07", due_date: "2026-12-13" }, window), {
    left: 0,
    width: 50,
    clippedStart: false,
    clippedEnd: false,
  });
  const clipped = barPlacement({ start_date: "2026-11-01", due_date: "2027-01-10" }, window);
  assert.equal(clipped.width, 100);
  assert.ok(clipped.clippedStart && clipped.clippedEnd);
  assert.equal(barPlacement({ start_date: "2027-02-01", due_date: "2027-02-05" }, window), null);
});

test("relative due labels and project grouping", () => {
  assert.equal(relativeDue({ due_date: "2026-12-06", status: "Open" }, "2026-12-09").label, "3d overdue");
  assert.equal(relativeDue({ due_date: "2026-12-10", status: "Open" }, "2026-12-09").label, "Tomorrow");
  assert.equal(relativeDue({ due_date: "2026-12-06", status: "Completed" }, "2026-12-09").tone, "muted");

  const groups = groupByProject([{ project: "Beta" }, { project: null }, { project: "Alpha" }, { project: "Beta" }]);
  assert.deepEqual(groups.map((group) => [group.label, group.tasks.length]), [
    ["Alpha", 1],
    ["Beta", 2],
    ["No project", 1],
  ]);
  assert.equal(isoWeek("2026-12-09"), 50);
  assert.equal(isoWeek("2027-01-01"), 53);
});

test("board editing requires workspace permission and task ownership or assignment", () => {
  const task = { created_by: 10, assignments: [{ user_id: 20, role: "Observer" }] };
  assert.equal(canEditTask(task, 30, "Administrator"), true);
  assert.equal(canEditTask(task, 30, "Manager"), true);
  assert.equal(canEditTask(task, 10, "Standard User"), true);
  assert.equal(canEditTask(task, 20, "Standard User"), true);
  assert.equal(canEditTask(task, 30, "Standard User"), false);
  assert.equal(canEditTask(task, 10, "Reader"), false);
  assert.equal(canEditTask(task, 10, undefined), false);
});

test("board moves require edit permission and an allowed transition to a different status", () => {
  const task = { status: "Open", allowed_statuses: ["Open", "In Progress", "Review"] };
  assert.equal(canMoveTask(task, "In Progress", true), true);
  assert.equal(canMoveTask(task, "Review", true), true);
  assert.equal(canMoveTask(task, "Open", true), false);
  assert.equal(canMoveTask(task, "Closed", true), false);
  assert.equal(canMoveTask(task, "In Progress", false), false);
});

test("timeline boundaries and shifts cross leap days and year ends", () => {
  assert.deepEqual(weekBoundaries("2024-02-29"), {
    today: "2024-02-29", weekEnd: "2024-03-03", nextWeekEnd: "2024-03-10",
  });
  const window = timelineWindow("2026-12-31", "2w");
  assert.equal(window.start, "2026-12-28");
  assert.equal(window.end, "2027-01-10");
  assert.equal(shiftAnchor("2024-03-01", "2w", -1), "2024-02-16");
});

test("timeline bars include single-day endpoints and handle missing dates", () => {
  const window = timelineWindow("2026-12-09", "2w");
  assert.deepEqual(barPlacement({ due_date: window.end }, window), {
    left: 13 / 14 * 100, width: 1 / 14 * 100, clippedStart: false, clippedEnd: false,
  });
  assert.equal(barPlacement({ start_date: "2026-12-10" }, window), null);
  assert.equal(barPlacement({ start_date: "2026-12-21", due_date: "2026-12-22" }, window), null);
});

test("due labels distinguish today, upcoming, and closed tasks", () => {
  assert.deepEqual(relativeDue({ status: "Open", due_date: "2026-12-09" }, "2026-12-09"), { label: "Today", tone: "warning" });
  assert.deepEqual(relativeDue({ status: "Open", due_date: "2026-12-15" }, "2026-12-09"), { label: "In 6d", tone: "default" });
  assert.deepEqual(relativeDue({ status: "Open", due_date: "2026-12-16" }, "2026-12-09"), { label: "16 Dec", tone: "default" });
  assert.deepEqual(relativeDue({ status: "Cancelled", due_date: "2026-12-01" }, "2026-12-09"), { label: "1 Dec", tone: "muted" });
  assert.deepEqual(relativeDue({ status: "Open" }, "2026-12-09"), { label: "No due date", tone: "muted" });
});

test("task owner prefers the owner assignment over the legacy responsible person", () => {
  assert.equal(taskOwner({ assignments: [{ role: "Contributor", display_name: "A" }, { role: "Owner", display_name: "B" }], responsible_person: "C" }), "B");
  assert.equal(taskOwner({ assignments: [], responsible_person: "C" }), "C");
  assert.equal(taskOwner({}), "");
});
