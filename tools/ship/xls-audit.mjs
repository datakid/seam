import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readCfb } from '../../js/core/cfb/read.js';
import { readXls } from '../../js/core/legacy/xls.js';
import { arg, fetchPinned, random, root } from './fetch.mjs';

const trials = Number(arg('trials', 3));
const dir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const index = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => e.healthy && (e.ext === 'xls' || e.ext === 'xlt'));
await fetchPinned(index, dir);

const cellsOf = (result) => {
  const map = new Map();
  for (const sheet of result.sheets) for (const row of sheet.rows) for (const cell of row.cells) map.set(`${sheet.at}|${cell.letters}${cell.row}`, `${cell.kind}|${cell.value}`);
  return map;
};

let files = 0;
let reads = 0;
let slowest = 0;
const bad = [];
const started = Date.now();
for (const name of readdirSync(dir).filter((x) => /\.(xls|xlt)$/.test(x)).sort()) {
  if (Date.now() - started > 240000) break;
  let cfb;
  try {
    cfb = readCfb(new Uint8Array(readFileSync(join(dir, name))));
  } catch {
    continue;
  }
  if (!cfb.ok) continue;
  const entry = cfb.find('Workbook') || cfb.find('Book');
  if (!entry) continue;
  const stream = cfb.read(entry);
  if (stream.bytes.length > 2000000) continue;
  const whole = readXls(stream.bytes, { holes: stream.holes });
  if (whole.findings.some((f) => f.code === 'XLS_ENCRYPTED')) continue;
  const base = cellsOf(whole);
  files++;
  const id = parseInt(name.slice(-12).replace(/\W/g, '').padEnd(6, '0').slice(0, 6), 36) % 1000000;
  for (const [kindIndex, kind] of ['cut', 'hole', 'zero'].entries()) {
    for (let i = 0; i < trials; i++) {
      const next = random(id + kindIndex * 100000 + i + 1);
      let bytes = stream.bytes;
      let holes = stream.holes || [];
      if (kind === 'cut') bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
      else if (kind === 'zero') {
        if (bytes.length < 1200) continue;
        const from = Math.floor(next() * (bytes.length - 300));
        const to = Math.min(bytes.length, from + 300 + Math.floor(next() * 6000));
        bytes = bytes.slice();
        bytes.fill(0, from, to);
      } else {
        const from = Math.floor(next() * bytes.length);
        const to = Math.min(bytes.length, from + 1 + Math.floor(next() * (next() < 0.5 ? 64 : 6000)));
        bytes = bytes.slice();
        bytes.fill(0, from, to);
        holes = [...holes, [from, to]];
      }
      const t0 = performance.now();
      const result = readXls(bytes, { holes });
      slowest = Math.max(slowest, Math.round(performance.now() - t0));
      reads++;
      const unsure = result.findings.some((f) => f.code === 'XLS_DATES_UNSURE');
      for (const [key, value] of cellsOf(result)) {
        const was = base.get(key);
        if (unsure && was !== undefined && value.startsWith('n|') && was.startsWith('n|') && Math.abs(Number(value.slice(2)) - Number(was.slice(2))) === 1462) continue;
        if (was !== value) {
          bad.push(`${name} ${kind} ${id + kindIndex * 100000 + i + 1} ${key} ${value.slice(0, 30)} was ${String(was).slice(0, 30)} [${result.findings.map((f) => f.code).join(',')}]`);
          break;
        }
      }
    }
  }
}
console.log(JSON.stringify({ files, reads, slowest, bad: bad.length }));
for (const line of bad.slice(0, 20)) console.log(line);
process.exit(bad.length ? 1 : 0);
