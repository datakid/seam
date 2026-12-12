import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCfb } from '../../js/core/cfb/read.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const size = Number(flag('size', '512'));
const seed = Number(flag('seed', '7'));
const out = flag('out', '');
const against = flag('against', '');
const min = Number(flag('min', '0'));
const MAIN = /^(WordDocument|1Table|0Table|Workbook|Book|PowerPoint Document|Current User)$/;

const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => e.healthy);
const rows = [];
for (const e of entries) {
  const path = join(dir, e.id);
  if (!existsSync(path)) continue;
  const bytes = new Uint8Array(readFileSync(path));
  const good = readCfb(bytes);
  if (!good.ok) continue;
  const names = [...good.streams.keys()].filter((n) => MAIN.test(n));
  if (!names.length) continue;
  const hurt = bytes.slice();
  for (let i = 0, x = seed; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    hurt[i] = x >>> 16;
  }
  const got = readCfb(hurt);
  const row = { id: e.id, ok: got.ok, wrong: [], lost: [], short: [] };
  for (const n of names) {
    const a = good.read(n).bytes;
    const r = got.ok ? got.read(n) : null;
    if (!r) {
      row.lost.push(n);
      continue;
    }
    const b = r.bytes;
    let differs = false;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        differs = true;
        break;
      }
    }
    if (differs) row.wrong.push(n);
    else if (a.length !== b.length) row.short.push(n);
  }
  rows.push(row);
}

const exact = (r) => r.ok && !r.wrong.length && !r.lost.length && !r.short.length;
const right = rows.filter(exact).length;
console.log(JSON.stringify({ files: rows.length, size, seed, exact: right, withWrongBytes: rows.filter((r) => r.wrong.length).length, lost: rows.filter((r) => r.lost.length).length }));
if (out) writeFileSync(out, JSON.stringify(rows));
let worse = 0;
if (against) {
  const before = new Map(JSON.parse(readFileSync(against, 'utf8')).map((r) => [r.id, r]));
  for (const r of rows) {
    const b = before.get(r.id);
    if (b && exact(b) && !exact(r)) {
      worse++;
      console.log('worse', r.id);
    }
  }
  console.log(JSON.stringify({ against, worse }));
}
if (!rows.length) {
  console.log('no corpus files in the cache; run tools/reach/cfb-check.mjs first');
  process.exit(1);
}
if (right < min || worse) process.exit(1);
