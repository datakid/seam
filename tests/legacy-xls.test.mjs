import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases } from './support/legacy/xls-cases.mjs';

const t = { assert: (c, m) => assert.ok(c, m), eq: (a, e, m) => assert.deepEqual(a, e, m) };
for (const [name, fn] of cases(t)) test(`xls: ${name}`, fn);
