import test from 'node:test';
import assert from 'node:assert/strict';
import { copy } from '../js/copy.js';
import { LIMITS } from '../js/queue.js';

const megabytes = LIMITS.bytes / 1000000;

test('the start screen and the scope dialog state the real file limits', () => {
  assert.ok(copy.limits.includes(`${LIMITS.files} files`));
  assert.ok(copy.limits.includes(`${megabytes} MB`));
  const limits = copy.scope.sections.find((s) => s.heading === 'Limits');
  assert.ok(limits.text.includes(`${LIMITS.files} files`));
  assert.ok(limits.text.includes(`${megabytes} MB`));
  assert.ok(limits.text.includes(`${LIMITS.budgetMs / 1000} seconds`));
});

test('the scope dialog no longer calls older files or passwords unsupported', () => {
  const text = JSON.stringify(copy.scope);
  assert.ok(!/not supported in this version/.test(text));
  assert.ok(/OpenDocument/.test(text));
  assert.ok(/Older Word \(\.doc\)/.test(text));
});

test('the oversize notice names the same limit', () => {
  assert.ok(copy.notice.tooLarge.includes(`${megabytes} MB`));
  assert.ok(copy.notice.tooLargeAny.includes(`${megabytes} MB`));
});
