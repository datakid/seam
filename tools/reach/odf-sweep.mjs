import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { damage, KINDS, caseSeed, hashString } from '../damage.mjs';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { paragraphsOf } from '../../js/core/odf/salvage.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { inputFor } from '../../tests/support/reach/odf-build.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const seeds = Number(flag('seeds', '2'));
const sample = Number(flag('sample', '1'));
const only = flag('only', null);
const kinds = flag('kinds', null) ? flag('kinds', null).split(',') : KINDS;
const outFile = flag('out', null);
const shard = flag('shard', '0/1').split('/').map(Number);
const reportFrom = flag('report', null);
const idsFile = flag('ids', null);
const wanted = idsFile ? new Set(readFileSync(idsFile, 'utf8').split('\n').filter(Boolean)) : null;
const dirFlag = flag('dir', null);
const fixtureDir = dirFlag ? resolve(dirFlag) : join(root, 'corpus/cache/reach/odf-gen');
const listed = dirFlag
  ? readdirSync(fixtureDir).filter((n) => /\.(odt|ods|odp|odg|ott|ots|otp|otg)$/.test(n)).map((n) => ({ id: n.slice(0, n.lastIndexOf('.')), ext: n.slice(n.lastIndexOf('.') + 1) }))
  : JSON.parse(readFileSync(join(root, 'corpus/reach/manifest.json'), 'utf8'));
const fixtures = listed
  .filter((f) => existsSync(join(fixtureDir, `${f.id}.${f.ext}`)))
  .filter((f) => !only || f.id.includes(only))
  .sort((a, b) => a.id.localeCompare(b.id));
const pathOf = (f) => join(fixtureDir, `${f.id}.${f.ext}`);

function tokensOf(bytes, names = ['content.xml', 'styles.xml']) {
  let files;
  try {
    files = unzipSync(bytes, { filter: (f) => names.includes(f.name) });
  } catch {
    return [];
  }
  const tokens = [];
  for (const name of names) {
    if (!files[name]) continue;
    let text;
    try {
      text = strFromU8(files[name]);
    } catch {
      continue;
    }
    for (const line of paragraphsOf(text)) for (const t of line.split(/\s+/)) if (t) tokens.push(t);
  }
  return tokens;
}

const pristine = new Map();
function pristineOf(f) {
  if (!pristine.has(f.id)) pristine.set(f.id, new Set(tokensOf(new Uint8Array(readFileSync(pathOf(f))))));
  return pristine.get(f.id);
}

const onlyBody = new Map();
function onlyBodyOf(f) {
  if (!onlyBody.has(f.id)) {
    const styles = new Set(tokensOf(new Uint8Array(readFileSync(pathOf(f))), ['styles.xml']));
    onlyBody.set(f.id, new Set([...bodyOf(f)].filter((t) => !styles.has(t))));
  }
  return onlyBody.get(f.id);
}

const bodyOnly = new Map();
function bodyOf(f) {
  if (!bodyOnly.has(f.id)) bodyOnly.set(f.id, new Set(tokensOf(new Uint8Array(readFileSync(pathOf(f))), ['content.xml'])));
  return bodyOnly.get(f.id);
}

const MARKUP = /="|">|\/>|<\/|<[A-Za-z][\w-]*:|\b[A-Za-z][\w-]*:[A-Za-z][\w-]*=|[A-Za-z]:[A-Za-z][\w-]*>|[A-Za-z]{3,}>/;

function classify(token, text) {
  if (text.includes(token)) return 'fragment';
  if (token.includes('\uFFFD')) return 'marked';
  if (MARKUP.test(token)) return 'markup';
  return 'other';
}

const textOf = new Map();
function pristineText(f) {
  if (!textOf.has(f.id)) textOf.set(f.id, [...pristineOf(f)].join(' '));
  return textOf.get(f.id);
}

const rows = [];
if (reportFrom) for (const path of reportFrom.split(',')) for (const line of readFileSync(path, 'utf8').split('\n')) if (line) rows.push(JSON.parse(line));
const started = Date.now();
let done = 0;
if (!reportFrom) for (const [number, f] of fixtures.entries()) {
  if (number % shard[1] !== shard[0]) continue;
  const bytes = new Uint8Array(readFileSync(pathOf(f)));
  const known = pristineOf(f);
  for (const kind of kinds) {
    for (let index = 0; index < seeds; index++) {
      const id = `${f.id}__${kind}__${index}`;
      if (wanted && !wanted.has(id)) continue;
      if (sample < 1 && hashString(id) % 100000 >= sample * 100000) continue;
      const seed = caseSeed(f.id, kind, index);
      const other = kind === 'concat' ? fixtures[hashString(id) % fixtures.length] : null;
      const out = damage(bytes, kind, seed, other ? { other: new Uint8Array(readFileSync(pathOf(other))) } : null);
      let result;
      try {
        result = await runPipeline(inputFor(out.bytes, `${id}.${f.ext}`), nodeEnv);
      } catch (error) {
        rows.push({ id, kind, fixture: f.id, outcome: 'threw', error: String(error && error.message || error) });
        continue;
      }
      const row = { id, kind, fixture: f.id, outcome: result.outcome, codes: result.findings.map((x) => x.code), declared: result.findings.some((x) => x.code === 'ZIP_ENTRY_CRC' && (x.part === 'content.xml' || x.part === 'styles.xml')), loss: result.findings.some((x) => x.severity === 'loss') };
      let tokens = null;
      if (result.output) tokens = tokensOf(result.output.bytes);
      else if (result.outcome === 'noProblems') tokens = tokensOf(out.bytes);
      if (tokens) {
        const allowed = other ? new Set([...known, ...pristineOf(other)]) : known;
        const missing = tokens.filter((t) => !allowed.has(t));
        const text = pristineText(f) + (other ? ` ${pristineText(other)}` : '');
        const classes = { fragment: 0, marked: 0, markup: 0, other: 0 };
        const samples = { markup: [], other: [] };
        for (const t of missing) {
          const c = classify(t, text);
          classes[c]++;
          if (samples[c] && samples[c].length < 4) samples[c].push(t.slice(0, 80));
        }
        row.tokens = tokens.length;
        row.fragment = classes.fragment;
        row.marked = classes.marked;
        row.markup = classes.markup;
        row.alien = classes.other;
        row.invented = classes.markup + classes.other;
        if (row.invented) row.sample = { markup: samples.markup, other: samples.other };
        const body = bodyOf(f);
        const master = tokens.filter((t) => known.has(t) && !body.has(t));
        row.master = master.length;
        if (master.length) row.masterSample = master.slice(0, 5);
        const present = new Set(tokens);
        let kept = 0;
        for (const t of body) if (present.has(t)) kept++;
        row.recall = body.size ? Math.round((kept / body.size) * 1000) / 1000 : null;
        const real = onlyBodyOf(f);
        let found = 0;
        for (const t of real) if (present.has(t)) found++;
        row.real = real.size ? Math.round((found / real.size) * 1000) / 1000 : null;
        row.realCount = found;
      }
      rows.push(row);
      done++;
    }
  }
}

const by = new Map();
for (const r of rows) {
  if (!by.has(r.kind)) by.set(r.kind, []);
  by.get(r.kind).push(r);
}
const labels = ['noProblems', 'repaired', 'partial', 'salvaged', 'failed', 'notSupported', 'threw'];
const lines = [];
lines.push(`${rows.length} damaged reads from ${fixtures.length} fixtures in ${Math.round((Date.now() - started) / 1000)} s.`);
lines.push('');
lines.push(`| Damage | Reads | ${labels.join(' | ')} | Invented text, declared | Invented text, not declared |`);
lines.push(`|---|---|${labels.map(() => '---').join('|')}|---|---|`);
const line = (name, list) => {
  const count = (l) => list.filter((r) => r.outcome === l).length;
  lines.push(`| ${name} | ${list.length} | ${labels.map(count).join(' | ')} | ${list.filter((r) => r.invented > 0 && r.declared).length} | ${list.filter((r) => r.invented > 0 && !r.declared).length} |`);
};
for (const kind of kinds) if (by.has(kind)) line(kind, by.get(kind));
line('all', rows);
const bad = rows.filter((r) => (r.invented > 0 && !r.declared) || r.outcome === 'threw');
const declaredRows = rows.filter((r) => r.invented > 0 && r.declared);
lines.push('');
lines.push(`Reads with text the undamaged file does not hold and no checksum finding on the part, or that threw: ${bad.length}.`);
for (const r of bad.slice(0, 40)) lines.push(`- ${r.id} ${r.outcome}${r.error ? ` ${r.error}` : ` ${r.invented} of ${r.tokens} tokens, e.g. ${JSON.stringify(r.sample)}`}`);
const silent = rows.filter((r) => r.invented > 0 && !r.loss);
lines.push('');
lines.push(`Reads with such text and no finding of severity \`loss\` at all: ${silent.length}.`);
for (const r of silent.slice(0, 40)) lines.push(`- ${r.id} ${r.outcome} ${r.invented} of ${r.tokens} tokens, e.g. ${JSON.stringify(r.sample).slice(0, 160)}`);
const masterRows = rows.filter((r) => r.master > 0 && r.outcome === 'salvaged');
lines.push('');
lines.push(`Salvaged reads whose text holds words that only styles.xml (master pages, headers, footers) has: ${masterRows.length} of ${rows.filter((r) => r.outcome === 'salvaged').length}.`);
for (const r of masterRows.slice(0, 12)) lines.push(`- ${r.id} ${r.master} of ${r.tokens} tokens, e.g. ${JSON.stringify(r.masterSample)}`);
lines.push('');
lines.push(`Reads with such text that carry the checksum finding (\`ZIP_ENTRY_CRC\`): ${declaredRows.length}.`);
for (const r of declaredRows.slice(0, 40)) lines.push(`- ${r.id} ${r.outcome} ${r.invented} of ${r.tokens} tokens, e.g. ${JSON.stringify(r.sample).slice(0, 160)}`);
process.stdout.write(lines.join('\n') + '\n');
if (outFile) {
  mkdirSync(dirname(resolve(outFile)), { recursive: true });
  writeFileSync(resolve(outFile), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
process.exitCode = bad.length ? 1 : 0;
