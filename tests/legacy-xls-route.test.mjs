import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases } from './support/legacy/xls-route-cases.mjs';
import { nodeEnv } from './support/reach/node-env.mjs';

const t = { assert: (c, m) => assert.ok(c, m), eq: (a, e, m) => assert.deepEqual(a, e, m) };
for (const [name, fn] of cases(t, nodeEnv)) test(`xls route: ${name}`, fn);
