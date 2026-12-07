import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { arg, root } from './fetch.mjs';

const baselinePath = join(root, 'docs', 'ship-healthy-baseline.json');
const out = arg('out', '/tmp/ship-healthy');
const write = process.argv.includes('--write');
if (!existsSync(join(root, 'corpus', 'cache', 'files'))) execFileSync('node', [join(root, 'tools', 'corpus-fetch.mjs'), '--report'], { cwd: root, stdio: 'ignore' });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync('node', [join(root, 'tools', 'run-seam.mjs'), '--in', join(root, 'corpus', 'cache', 'files'), '--out', out, '--browser', 'chromium', '--pages', '1'], { cwd: root, stdio: 'ignore', maxBuffer: 1 << 28 });
const cases = JSON.parse(readFileSync(join(out, 'seam.json'), 'utf8')).cases;
const summary = {};
for (const [name, entry] of Object.entries(cases)) {
  summary[name] = { outcome: entry.outcome, tier: entry.tier, codes: (entry.findings || []).map((f) => (typeof f === 'string' ? f : f.code)).sort() };
}
if (write) {
  writeFileSync(baselinePath, `${JSON.stringify(summary, null, 0)}\n`);
  console.log(JSON.stringify({ wrote: Object.keys(summary).length }));
  process.exit(0);
}
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const counts = {};
for (const entry of Object.values(summary)) counts[entry.outcome] = (counts[entry.outcome] || 0) + 1;
const same = (a, b) => Boolean(a && b) && a.outcome === b.outcome && a.tier === b.tier && JSON.stringify(a.codes) === JSON.stringify(b.codes);
const different = Object.keys(baseline).filter((name) => !same(baseline[name], summary[name]));
console.log(JSON.stringify({ files: Object.keys(summary).length, counts, different: different.length }));
for (const name of different.slice(0, 20)) console.log(name, JSON.stringify(baseline[name]), JSON.stringify(summary[name]));
process.exit(different.length ? 1 : 0);
