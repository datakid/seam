import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { paragraphsOf } from '../../js/core/odf/salvage.js';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { inputFor } from '../../tests/support/reach/odf-build.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const dir = resolve(flag('dir', '.'));
const outDir = flag('out') ? resolve(flag('out')) : null;
const seeds = Number(flag('seeds', '1'));
const rowsFile = flag('rows');
const limit = Number(flag('limit', '0'));
const onlyKinds = flag('kinds') ? flag('kinds').split(',') : null;
const keepDir = flag('keep') ? resolve(flag('keep')) : null;

const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

function rng(seed) {
  let a = createHash('sha256').update(String(seed)).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => {
    ok = false;
  });
  try {
    parser.write(text).close();
  } catch {
    ok = false;
  }
  return ok;
}

const words = (lines) => (lines.join(' ').match(/[\p{L}\p{N}]+/gu) || []).map((w) => w.toLowerCase());

function damageKinds(bytes, random) {
  const at = (low, high) => Math.floor(low + random() * Math.max(1, high - low));
  const n = bytes.length;
  const out = [];
  for (const pct of [25, 50, 75, 95]) out.push(['cut' + pct, bytes.slice(0, Math.floor((n * pct) / 100))]);
  for (const size of [64, 1024, 8192]) {
    if (n < 4 * size + 4096) continue;
    const from = at(2048, n - size - 1);
    const cutHole = new Uint8Array(n - size);
    cutHole.set(bytes.subarray(0, from));
    cutHole.set(bytes.subarray(from + size), from);
    out.push(['hole' + size, cutHole]);
  }
  const noisy = bytes.slice();
  for (let i = 0; i < 16; i++) noisy[at(1024, n)] = at(0, 256);
  out.push(['noise', noisy]);
  out.push(['tail', bytes.slice(0, Math.max(100, n - at(30, 300)))]);
  const text = decoder.decode(bytes);
  const flip = text.replace(/(xmlns:(?:text|table|office|style)=")urn:oasis:names:tc:opendocument:xmlns:([a-z-]+):1\.0"/, (_, lead, name) => `${lead}urn:oasis:names:tc:opendocument:xmlns:${name}:1.1"`);
  if (flip !== text) out.push(['ns', encoder.encode(flip)]);
  out.push(['nomime', encoder.encode(text.replace(/ office:mimetype="[^"]*"/, ''))]);
  out.push(['wrongmime', encoder.encode(text.replace(/(office:mimetype="application\/vnd\.oasis\.opendocument\.)([a-z-]+)"/, (_, lead, kind) => `${lead}${kind === 'text' ? 'spreadsheet' : 'text'}"`))]);
  out.push(['badmime', encoder.encode(text.replace(/(office:mimetype="application\/vnd\.oasis\.opendocument\.)([a-z-]+)"/, (_, lead, kind) => `${lead}${kind.slice(0, -1)}u"`))]);
  const junk = Array.from({ length: 300 }, () => 32 + at(0, 90));
  const lead = new Uint8Array(junk.length + n);
  lead.set(junk);
  lead.set(bytes, junk.length);
  out.push(['lead', lead]);
  if (n > 12288) {
    const zeroed = bytes.slice();
    zeroed.fill(0, 0, 4096);
    out.push(['zero4096', zeroed]);
    out.push(['lose4096', bytes.slice(4096)]);
    const head = bytes.slice();
    for (let i = 0; i < 512; i++) head[i] = at(0, 256);
    out.push(['head512', head]);
  }
  return onlyKinds ? out.filter(([kind]) => onlyKinds.includes(kind)) : out;
}

function textOf(result) {
  if (!result.output) return null;
  if (/\.fod[a-z]$/.test(result.output.name)) return paragraphsOf(decoder.decode(result.output.bytes));
  const parts = unzipSync(result.output.bytes);
  return paragraphsOf(strFromU8(parts['content.xml']));
}

const files = readdirSync(dir).filter((name) => /\.fod[a-z]$/.test(name)).sort();
const chosen = limit ? files.slice(0, limit) : files;
if (outDir) mkdirSync(outDir, { recursive: true });
const rows = [];
let healthy = { files: 0, noProblems: 0, other: [], throws: [] };

for (const name of chosen) {
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  const original = new Set(words(paragraphsOf(decoder.decode(bytes))));
  try {
    const clean = await runPipeline(inputFor(bytes, name), nodeEnv);
    healthy.files++;
    if (clean.outcome === 'noProblems') healthy.noProblems++;
    else healthy.other.push(`${name}: ${clean.outcome} ${clean.findings.map((f) => f.code).join(',')}`);
  } catch (error) {
    healthy.throws.push(`${name}: ${error.message}`);
  }
  for (let seed = 0; seed < seeds; seed++) {
    const random = rng(`${name}:${seed}`);
    for (const [kind, damaged] of damageKinds(bytes, random)) {
      const row = { file: name, seed, kind };
      try {
        const result = await runPipeline(inputFor(damaged, name), nodeEnv);
        row.outcome = result.outcome;
        row.detected = result.detected ? result.detected.kind : null;
        row.codes = result.findings.map((f) => f.code);
        row.output = result.output ? result.output.name : null;
        const lines = textOf(result);
        if (lines) {
          const got = words(lines);
          const kept = new Set(got);
          let hit = 0;
          for (const w of original) if (kept.has(w)) hit++;
          row.recall = original.size ? hit / original.size : 1;
          row.foreign = got.filter((w) => !original.has(w)).length;
        }
        if (keepDir && (result.outcome === 'failed' || result.outcome === 'notSupported' || row.recall < 0.5)) {
          mkdirSync(keepDir, { recursive: true });
          writeFileSync(join(keepDir, `${name}__${kind}__${seed}`), damaged);
        }
        if (result.output && /\.fod[a-z]$/.test(result.output.name)) {
          row.wellFormed = wellFormed(decoder.decode(result.output.bytes));
        }
        if (outDir && result.output) writeFileSync(join(outDir, `${name.slice(0, name.lastIndexOf('.'))}__${kind}__${seed}${result.output.name.slice(result.output.name.lastIndexOf('.'))}`), result.output.bytes);
      } catch (error) {
        row.outcome = 'THROW';
        row.error = String(error && error.message).slice(0, 120);
      }
      rows.push(row);
    }
  }
}

const by = {};
for (const row of rows) {
  const slot = (by[row.kind] ||= { n: 0, outcomes: {}, recall: [], foreignReads: 0, notWellFormed: 0, throws: 0 });
  slot.n++;
  slot.outcomes[row.outcome] = (slot.outcomes[row.outcome] || 0) + 1;
  if (row.recall !== undefined) slot.recall.push(row.recall);
  if (row.foreign > 0) slot.foreignReads++;
  if (row.wellFormed === false) slot.notWellFormed++;
  if (row.outcome === 'THROW') slot.throws++;
}
const median = (list) => (list.length ? list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
console.log(`healthy: ${healthy.files} files, ${healthy.noProblems} No problems, ${healthy.other.length} other, ${healthy.throws.length} throws`);
for (const line of healthy.other.slice(0, 10)) console.log('  ', line);
for (const [kind, slot] of Object.entries(by)) {
  const outcomes = Object.entries(slot.outcomes).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`${kind.padEnd(10)} ${String(slot.n).padStart(5)}  ${outcomes}  | median recall ${median(slot.recall) === null ? '-' : median(slot.recall).toFixed(3)}  foreign reads ${slot.foreignReads}  not well formed ${slot.notWellFormed}  throws ${slot.throws}`);
}
if (rowsFile) writeFileSync(rowsFile, JSON.stringify(rows));
