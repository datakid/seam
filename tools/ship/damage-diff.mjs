import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed, KINDS } from '../damage.mjs';
import { loadManifest, cachePath } from '../corpus-fetch.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { arg, root } from './fetch.mjs';

const ref = arg('ref', 'HEAD~1');
const files = Number(arg('files', '35'));
const [shard, shards] = arg('shard', '0/1').split('/').map(Number);
const tree = '/tmp/ship-ref';
rmSync(tree, { recursive: true, force: true });
execFileSync('git', ['worktree', 'prune'], { cwd: root });
execFileSync('git', ['worktree', 'add', '--detach', tree, ref], { cwd: root, stdio: 'ignore' });
symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'));
const old = (await import(pathToFileURL(join(tree, 'js/core/pipeline.js')).href)).runPipeline;
const entries = loadManifest('healthy').filter((e) => existsSync(cachePath(e)) && e.bytes < 2 * 1024 * 1024).sort((a, b) => a.id.localeCompare(b.id));
const step = Math.max(1, Math.floor(entries.length / files));
const picked = entries.filter((_, i) => i % step === 0).filter((_, i) => i % shards === shard);

const run = (pipeline, name, bytes) => {
  const data = bytes.slice();
  return pipeline({ name, size: data.length, buffer: data.buffer }, nodeEnv);
};
const shape = (r) => `${r.outcome} ${(r.findings || []).map((f) => f.code).sort().join(',')}`;

console.error = () => {};
let cases = 0;
let different = 0;
let secondPass = 0;
let labels = 0;
let msBefore = 0;
let msAfter = 0;
let slowBefore = 0;
let slowAfter = 0;
for (const entry of picked) {
  const bytes = new Uint8Array(readFileSync(cachePath(entry)));
  const other = new Uint8Array(readFileSync(cachePath(entries[(entries.indexOf(entry) + 1) % entries.length])));
  for (const kind of KINDS) {
    const name = `${entry.id}.${entry.ext}`;
    const hit = damage(bytes, kind, caseSeed(entry.id, kind, 0), kind === 'concat' ? { other } : null).bytes;
    const t0 = performance.now();
    const before = await run(old, name, hit);
    const t1 = performance.now();
    const after = await run(runPipeline, name, hit);
    const t2 = performance.now();
    msBefore += t1 - t0;
    msAfter += t2 - t1;
    slowBefore = Math.max(slowBefore, t1 - t0);
    slowAfter = Math.max(slowAfter, t2 - t1);
    cases++;
    if (before.outcome !== after.outcome) labels++;
    if (shape(before) !== shape(after)) {
      different++;
      console.log(`DIFF ${entry.id} ${kind}: ${before.outcome} -> ${after.outcome}`);
    }
    if (!after.output) continue;
    const again = await run(runPipeline, after.output.name || name, new Uint8Array(after.output.bytes));
    if (again.outcome === 'noProblems') continue;
    secondPass++;
    console.log(`SECOND ${entry.id} ${kind}: ${shape(again)}`);
  }
}
execFileSync('git', ['worktree', 'remove', '--force', tree], { cwd: root });
console.log(JSON.stringify({ cases, different, labels, secondPass, msBefore: Math.round(msBefore), msAfter: Math.round(msAfter), slowBefore: Math.round(slowBefore), slowAfter: Math.round(slowAfter) }));
process.exit(secondPass ? 1 : 0);
