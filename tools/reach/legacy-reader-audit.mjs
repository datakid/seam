import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed } from '../damage.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cacheDir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const out = resolve(flag('out', '/tmp/legacy-reader-audit'));
const seeds = Number(flag('seeds', '1'));
const kinds = flag('kinds', 'truncate,zero512,zero4096,losttail,head,bitflip,insert,dropblock,padzero,prefix,suffix').split(',');
const exts = flag('ext', 'doc,dot,xls,ppt').split(',');
const part = flag('part', '0/1').split('/').map(Number);
const maxBytes = Number(flag('max', String(6 * 1024 * 1024)));

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
}

const env = { isWellFormed: async (text) => wellFormed(text), progress: () => {} };
mkdirSync(join(out, 'files'), { recursive: true });
const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8'))
  .filter((e) => exts.includes(e.ext) && existsSync(join(cacheDir, e.id)))
  .sort((a, b) => (a.id < b.id ? -1 : 1))
  .filter((e, i) => i % part[1] === part[0]);
const rows = [];
let serial = 0;

async function read(id, source, ext, kind, bytes) {
  const data = bytes.slice();
  let r;
  try {
    r = await runPipeline({ name: `${source}`, size: data.length, buffer: data.buffer }, env);
  } catch (error) {
    rows.push({ id, source, ext, kind, threw: String(error && error.message).slice(0, 200) });
    return;
  }
  const row = { id, source, ext, kind, outcome: r.outcome, codes: (r.findings || []).map((f) => f.code), output: null };
  if (r.output && r.output.bytes) {
    const file = `r${part[0]}-${serial++}${extname(r.output.name)}`;
    writeFileSync(join(out, 'files', file), r.output.bytes);
    row.output = file;
  }
  rows.push(row);
}

for (const entry of entries) {
  const buffer = readFileSync(join(cacheDir, entry.id));
  if (buffer.length > maxBytes || createHash('sha256').update(buffer).digest('hex') !== entry.sha256) continue;
  const bytes = new Uint8Array(buffer);
  await read(`${entry.id}__healthy__0`, entry.id, entry.ext, 'healthy', bytes);
  for (const kind of kinds) {
    for (let index = 0; index < seeds; index++) {
      const hit = damage(bytes, kind, caseSeed(entry.id, kind, index));
      await read(`${entry.id}__${kind}__${index}`, entry.id, entry.ext, kind, hit.bytes);
    }
  }
}
writeFileSync(join(out, `rows-${part[0]}.json`), JSON.stringify(rows));
console.log(`${entries.length} files, ${rows.length} reads, ${rows.filter((r) => r.output).length} outputs, ${rows.filter((r) => r.threw).length} threw`);
