import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudget, spend, spent } from '../js/core/budget.js';

test('budget: work is counted, and the budget is spent only past its limit', () => {
  const budget = createBudget(100, 1e9);
  assert.equal(spent(budget), false);
  spend(budget, 100);
  assert.equal(spent(budget), false);
  spend(budget, 0.5);
  assert.equal(spent(budget), true);
});

test('budget: spending is additive and never resets', () => {
  const budget = createBudget(10, 1e9);
  for (let i = 0; i < 10; i++) spend(budget, 1);
  assert.equal(budget.used, 10);
  assert.equal(spent(budget), false);
  spend(budget, 1);
  assert.equal(spent(budget), true);
  assert.equal(spent(budget), true);
});

test('budget: the watchdog ends a budget that still has work left', () => {
  const budget = createBudget(1e12, -1);
  assert.equal(spent(budget), true);
});

test('budget: a far watchdog never decides the outcome', () => {
  const small = createBudget(5, 1e12);
  const large = createBudget(5, 1e15);
  for (let i = 0; i < 6; i++) {
    spend(small, 1);
    spend(large, 1);
  }
  assert.equal(spent(small), spent(large));
});
