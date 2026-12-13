import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve, extname, basename } from 'node:path';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed } from '../damage.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const dir = resolve(flag('dir', '.'));
const out = resolve(flag('out', '/tmp/flat-audit'));
const seeds = Number(flag('seeds', '2'));
const maxBytes = Number(flag('max', String(3 * 1024 * 1024)));
const pattern = new RegExp(flag('pattern', '\\.fod[tsp]$'));
const kinds = (flag('kinds', 'truncate,zero512,zero4096,losttail,head,bitflip,insert,dropblock,padzero,prefix,suffix')).split(',');

mkdirSync(join(out, 'files'), { recursive: true });
const part = flag('part', '0/1').split('/').map(Number);
const files = readdirSync(dir).filter((n) => pattern.test(n) && statSync(join(dir, n)).size <= maxBytes).sort().filter((n, i) => i % part[1] === part[0]);
const rows = [];

async function read(id, source, bytes, name, kind) {
  const data = bytes.slice();
  let r;
  try {
    r = await runPipeline({ name, size: data.length, buffer: data.buffer }, nodeEnv);
  } catch (error) {
    rows.push({ id, source, kind, threw: String(error && error.message).slice(0, 200) });
    return;
  }
  const row = { id, source, kind, outcome: r.outcome, codes: (r.findings || []).map((f) => f.code), output: null };
  if (r.output && r.output.bytes) {
    const file = `${id}__${r.output.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    writeFileSync(join(out, 'files', file), r.output.bytes);
    row.output = file;
  }
  rows.push(row);
}

for (const name of files) {
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  const source = basename(name);
  await read(`${source}__healthy__0`, source, bytes, name, 'healthy');
  for (const kind of kinds) {
    for (let index = 0; index < seeds; index++) {
      const hit = damage(bytes, kind, caseSeed(source, kind, index));
      await read(`${source}__${kind}__${index}`, source, hit.bytes, name, kind);
    }
  }
}
writeFileSync(join(out, `rows-${part[0]}.json`), JSON.stringify(rows));
const threw = rows.filter((r) => r.threw).length;
console.log(`${files.length} files, ${rows.length} reads, ${rows.filter((r) => r.output).length} outputs, ${threw} threw`);
