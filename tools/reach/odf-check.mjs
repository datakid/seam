import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { runPipeline } from '../../js/core/pipeline.js';
import { identify } from '../../js/core/identify.js';
import { nodeEnv } from '../../tests/support/reach/odf-build.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  if (at === -1) return null;
  const value = args[at + 1];
  args.splice(at, 2);
  return value;
};
const outDir = flag('--outputs');
const log = flag('--log');
if (!log || !args.length) {
  console.error('usage: node tools/reach/odf-check.mjs --log <out.jsonl> [--outputs <dir>] <file|@list>...');
  process.exit(2);
}
const files = args.flatMap((arg) => (arg.startsWith('@') ? readFileSync(arg.slice(1), 'utf8').split('\n').filter(Boolean) : [arg]));
if (outDir) mkdirSync(outDir, { recursive: true });
const done = new Set();
if (existsSync(log)) for (const line of readFileSync(log, 'utf8').split('\n').filter(Boolean)) done.add(JSON.parse(line).file);

let i = 0;
for (const file of files) {
  i++;
  if (done.has(file)) continue;
  const bytes = readFileSync(file);
  const copy = new Uint8Array(bytes);
  const started = performance.now();
  let row;
  try {
    const kind = identify(copy).kind;
    const result = await runPipeline({ name: basename(file), size: copy.length, buffer: copy.slice().buffer }, nodeEnv);
    row = {
      file,
      kind,
      outcome: result.outcome,
      chip: result.detected && result.detected.chip,
      findings: result.findings.map((f) => `${f.code}${f.part ? `@${f.part}` : ''}`),
      output: result.output ? result.output.name : null,
      ms: Math.round(performance.now() - started)
    };
    if (outDir && result.output) {
      const name = `${String(i).padStart(5, '0')}-${result.output.name.replace(/[^A-Za-z0-9._()-]+/g, '_')}`;
      writeFileSync(join(outDir, name), result.output.bytes);
      row.saved = name;
    }
  } catch (error) {
    row = { file, crash: String(error && error.stack ? error.stack : error).slice(0, 400) };
  }
  appendFileSync(log, JSON.stringify(row) + '\n');
}
