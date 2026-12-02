import { test, assert, eq } from './harness.js';
import { cases } from './support/legacy/xls-cases.mjs';

const t = { assert: (c, m) => assert(c, m), eq: (a, e, m) => eq(a, e, m) };
for (const [name, fn] of cases(t)) test(`xls: ${name}`, fn);
