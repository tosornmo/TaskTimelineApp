import assert from "node:assert/strict";
import { test } from "node:test";
import { allocatedHours, allocationExceeds, formatAllocation } from "../src/projectViewModel.js";

test("UC-23–24: sum only the selected member's project allocations", () => {
  const resources = [
    { project_id: 1, user_id: 2, weekly_hours: 3.5 },
    { project_id: 2, user_id: 2, weekly_hours: 4 },
    { project_id: 1, user_id: 3, weekly_hours: 20 },
  ];
  assert.equal(allocatedHours(resources, 2), 7.5);
  assert.equal(allocatedHours(resources, 3), 20);
  assert.equal(allocatedHours(resources, 4), 0);
  assert.equal(allocationExceeds(allocatedHours(resources, 2), 7.5, 2), false);
  assert.equal(allocationExceeds(allocatedHours(resources, 2), 7.49, 2), true);
});

test("UC-24: decimal roundoff does not falsely flag an exact-capacity allocation", () => {
  const resources = [
    { project_id: 1, user_id: 2, weekly_hours: 0.1 },
    { project_id: 2, user_id: 2, weekly_hours: 0.2 },
  ];
  const total = allocatedHours(resources, 2);
  assert.equal(formatAllocation(total), 0.3);
  assert.equal(allocationExceeds(total, 0.3, resources.length), false);
  assert.equal(allocationExceeds(total, 0.299, resources.length), true);
});
