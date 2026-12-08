import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed } from '../damage.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { root } from './fetch.mjs';

const cases = [
  ['libreoffice-fdo63053', 'docx', 'bitflip', 0],
  ['libreoffice-tdf120551', 'docx', 'bitflip', 2],
  ['libreoffice-tdf110440', 'xlsx', 'bitflip', 2],
  ['libreoffice-test', 'ppsx', 'bitflip', 2]
];
const extra = process.argv.slice(2).map((a) => a.split(':'));
for (const [id, ext, kind, index] of extra) cases.push([id, ext, kind || 'bitflip', Number(index || 0)]);

let failed = 0;
for (const [id, ext, kind, index] of cases) {
  const path = join(root, 'corpus', 'cache', 'files', `${id}.${ext}`);
  if (!existsSync(path)) {
    console.log(`SKIP ${id}: run node tools/corpus-fetch.mjs first`);
    continue;
  }
  const hit = damage(new Uint8Array(readFileSync(path)), kind, caseSeed(id, kind, index));
  const data = hit.bytes.slice();
  const first = await runPipeline({ name: `${id}.${ext}`, size: data.length, buffer: data.buffer }, nodeEnv);
  if (!first.output) {
    console.log(`ok   ${id} ${kind} ${index}: first ${first.outcome}, no output`);
    continue;
  }
  const out = first.output.bytes.slice();
  const second = await runPipeline({ name: first.output.name || `${id}.${ext}`, size: out.length, buffer: out.buffer }, nodeEnv);
  const pass = second.outcome === 'noProblems';
  if (!pass) failed++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${id} ${kind} ${index}: first ${first.outcome}, second ${second.outcome} [${(second.findings || []).map((f) => f.code).join(',')}]`);
}
process.exit(failed ? 1 : 0);
