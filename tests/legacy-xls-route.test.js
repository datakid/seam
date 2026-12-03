import { test, assert, eq, env } from './harness.js';
import { cases } from './support/legacy/xls-route-cases.mjs';

const t = { assert: (c, m) => assert(c, m), eq: (a, e, m) => eq(a, e, m) };
for (const [name, fn] of cases(t, env)) test(`xls route: ${name}`, fn);
