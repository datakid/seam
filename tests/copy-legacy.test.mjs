import test from 'node:test';
import assert from 'node:assert/strict';
import { copy } from '../js/copy.js';

test('copy: an older file that cannot be read is not called unsupported', () => {
  for (const ext of ['.doc', '.xls', '.ppt']) {
    const text = copy.detection.legacy(ext);
    assert.ok(text.includes(ext));
    assert.ok(/could not read/i.test(text));
    assert.ok(!/only repairs/i.test(text));
  }
});
