import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage } from '../damage.mjs';
import { recall } from '../text-extract.mjs';
import { docxTokens, xlsxTokens, pptxTokens } from './legacy-text.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cacheDir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const kinds = flag('kinds', 'prefix,head').split(',');
const seeds = Number(flag('seeds', '2'));
const only = flag('only', '');
const exts = flag('ext', 'doc,dot,xls,ppt').split(',');
const outFile = flag('out', '');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
}

const env = { isWellFormed: async (text) => wellFormed(text), progress: () => {} };

async function run(name, bytes) {
  const copy = bytes.slice();
  return runPipeline({ name, size: copy.length, buffer: copy.buffer }, env);
}

function tokensOf(output) {
  const ext = output.name.split('.').pop();
  if (ext === 'xlsx') return xlsxTokens(output.bytes);
  if (ext === 'pptx') return pptxTokens(output.bytes);
  return docxTokens(output.bytes);
}

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => exts.includes(e.ext) && (!only || e.id.includes(only)));
const rows = [];
let done = 0;
for (const entry of entries) {
  const target = join(cacheDir, entry.id);
  if (!existsSync(target) || sha256(readFileSync(target)) !== entry.sha256) continue;
  const bytes = new Uint8Array(readFileSync(target));
  const base = await run(entry.id, bytes);
  const baseTokens = base.output ? tokensOf(base.output) : null;
  const baseSet = baseTokens ? new Set(baseTokens) : null;
  const group = entry.ext === 'dot' ? 'doc' : entry.ext;
  for (const kind of kinds) {
    for (let seed = 0; seed < seeds; seed++) {
      const hurt = damage(bytes, kind, seed);
      let result;
      let threw = false;
      try {
        result = await run(entry.id, hurt.bytes);
      } catch {
        threw = true;
      }
      const row = { id: entry.id, group, kind, seed, base: base.outcome, outcome: threw ? 'threw' : result.outcome, same: null, recall: null, invented: null, internal: false };
      if (!threw) {
        row.internal = result.findings.some((f) => f.code === 'INTERNAL_ERROR');
        if (result.output && baseTokens) {
          const ours = tokensOf(result.output);
          row.same = same(ours, baseTokens);
          row.recall = baseTokens.length ? recall(baseTokens, ours) : null;
          const alien = new Set(ours.filter((t) => !baseSet.has(t)));
          row.invented = alien.size;
          if (alien.size) row.sample = [...alien].slice(0, 5);
        }
      }
      rows.push(row);
    }
  }
  if (++done % 200 === 0) process.stderr.write(`${done}/${entries.length}\n`);
}

const q = (v, p) => v.slice().sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))];
for (const group of ['doc', 'xls', 'ppt']) {
  for (const kind of kinds) {
    const set = rows.filter((r) => r.group === group && r.kind === kind && r.base === 'salvaged');
    if (!set.length) continue;
    const counts = {};
    for (const r of set) counts[r.outcome] = (counts[r.outcome] || 0) + 1;
    const saved = set.filter((r) => r.recall !== null);
    const identical = saved.filter((r) => r.same).length;
    const line = saved.length ? `output ${saved.length}, identical to the undamaged output ${identical}, recall median ${q(saved.map((r) => r.recall), 0.5).toFixed(3)} p10 ${q(saved.map((r) => r.recall), 0.1).toFixed(3)}` : 'no output';
    console.log(`${group} ${kind}: ${set.length} damaged files from ${new Set(set.map((r) => r.id)).size} salvaged originals ${JSON.stringify(counts)}; ${line}; reads with tokens the undamaged output does not have ${saved.filter((r) => r.invented > 0).length}; threw ${set.filter((r) => r.outcome === 'threw').length}, INTERNAL_ERROR ${set.filter((r) => r.internal).length}`);
    for (const r of saved.filter((x) => x.invented > 0).slice(0, 8)) console.log(`  ${r.id} ${r.kind} seed ${r.seed}: ${r.invented} tokens, e.g. ${JSON.stringify(r.sample)}`);
  }
}
if (outFile) {
  mkdirSync(dirname(resolve(outFile)), { recursive: true });
  writeFileSync(resolve(outFile), JSON.stringify(rows));
}
