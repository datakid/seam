import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../js/core/pipeline.js';
import { damage, caseSeed, hashString, KINDS } from './damage.mjs';
import { extractText } from './text-extract.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { SaxesParser } = createRequire(join(root, 'package.json'))('saxes');

function arg(name, fallback) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : fallback;
}

const sample = Number(arg('--sample', '0.25'));
const seeds = Number(arg('--seeds', '1'));
const maxBytes = Number(arg('--max-bytes', '3000000'));
const kinds = arg('--kinds', KINDS.filter((kind) => kind !== 'concat').join(',')).split(',');
const gate = arg('--gate', null);
const show = Number(arg('--show', '12'));
const dir = resolve(arg('--dir', join(root, 'corpus', 'cache', 'files')));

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

function charSubsequence(small, large) {
  let at = 0;
  for (const ch of small) {
    at = large.indexOf(ch, at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

function foreignTokens(output, original) {
  const found = [];
  let from = 0;
  for (const token of output) {
    let at = from;
    while (at < original.length && !charSubsequence(token, original[at])) at++;
    if (at === original.length) found.push(token);
    else from = at;
  }
  return found;
}

const files = readdirSync(dir)
  .filter((name) => /\.(docx|xlsx|pptx)$/i.test(name))
  .filter((name) => statSync(join(dir, name)).size <= maxBytes)
  .filter((name) => (hashString(name) % 1000) / 1000 < sample)
  .sort();

const table = new Map();
const examples = [];
let reads = 0;
let started = Date.now();

for (const name of files) {
  const stem = name.replace(/\.[^.]+$/, '');
  const original = new Uint8Array(readFileSync(join(dir, name)));
  if (process.argv.includes('--progress')) process.stderr.write(`${name} ${Math.round((Date.now() - started) / 1000)} s\n`);
  const wanted = extractText(original);
  if (!wanted.ok || wanted.tokens.length === 0) continue;
  for (const kind of kinds) {
    for (let seed = 0; seed < seeds; seed++) {
      const made = damage(original, kind, caseSeed(stem, kind, seed)).bytes;
      let result;
      try {
        result = await runPipeline({ name, size: made.length, buffer: made.slice().buffer }, { isWellFormed: async (text) => wellFormed(text), progress: () => {} });
      } catch (error) {
        console.error(`${stem} ${kind} ${seed}: threw ${error.message}`);
        process.exitCode = 1;
        continue;
      }
      reads++;
      const row = table.get(kind) || { reads: 0, outputs: 0, declared: 0, undeclared: 0 };
      table.set(kind, row);
      row.reads++;
      if (!result.output) continue;
      row.outputs++;
      const got = extractText(new Uint8Array(result.output.bytes));
      if (!got.ok) continue;
      const foreign = foreignTokens(got.tokens, wanted.tokens);
      if (foreign.length === 0) continue;
      const declared = (result.findings || []).some((finding) => finding.severity === 'loss');
      row[declared ? 'declared' : 'undeclared']++;
      if (!declared) examples.push({ stem, ext: name.split('.').pop(), kind, seed, outcome: result.outcome, count: foreign.length, first: foreign.slice(0, 3) });
    }
  }
}

const lines = ['| Kind | Reads | Outputs | Foreign text, loss declared | Foreign text, nothing declared |', '|---|---|---|---|---|'];
let totals = { reads: 0, outputs: 0, declared: 0, undeclared: 0 };
for (const [kind, row] of [...table.entries()].sort()) {
  lines.push(`| ${kind} | ${row.reads} | ${row.outputs} | ${row.declared} | ${row.undeclared} |`);
  for (const key of Object.keys(totals)) totals[key] += row[key];
}
lines.push(`| all | ${totals.reads} | ${totals.outputs} | ${totals.declared} | ${totals.undeclared} |`);
console.log(`${files.length} healthy files, ${reads} damaged reads in ${Math.round((Date.now() - started) / 1000)} s\n`);
console.log(lines.join('\n'));
if (examples.length > 0) {
  console.log('\nForeign text with no loss finding:');
  for (const item of examples.slice(0, show)) console.log(`- ${item.stem}.${item.ext} ${item.kind} seed ${item.seed}: ${item.outcome}, ${item.count} tokens, e.g. ${JSON.stringify(item.first)}`);
}
if (gate !== null && totals.undeclared > Number(gate)) {
  console.error(`\n${totals.undeclared} reads hold foreign text with nothing declared (gate ${gate})`);
  process.exit(1);
}
