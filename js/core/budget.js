function clock() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function createBudget(units, watchdogMs) {
  return { used: 0, limit: units, until: clock() + watchdogMs };
}

export function spend(budget, units) {
  budget.used += units;
}

export function spent(budget) {
  return budget.used > budget.limit || clock() > budget.until;
}
