export function allocatedHours(resources, userId) {
  return resources.filter((item) => item.user_id === userId)
    .reduce((sum, item) => sum + item.weekly_hours, 0);
}

export function allocationExceeds(total, capacity, count) {
  return total - capacity > Number.EPSILON * Math.max(1, Math.abs(total), Math.abs(capacity)) * Math.max(1, count);
}

export function formatAllocation(value) {
  return Number(value.toPrecision(12));
}
