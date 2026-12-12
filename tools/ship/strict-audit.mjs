import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed, KINDS } from '../damage.mjs';
import { loadManifest, cachePath } from '../corpus-fetch.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { arg } from './fetch.mjs';

const files = Number(arg('files', '72'));
const [shard, shards] = arg('shard', '0/1').split('/').map(Number);
const outDir = arg('out', '/tmp/strict-audit');
const budget = Number(arg('seconds', '240')) * 1000;
mkdirSync(outDir, { recursive: true });

const entries = loadManifest('healthy')
  .filter((e) => ['docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm'].includes(e.ext) && e.bytes < 2 * 1024 * 1024)
  .sort((a, b) => a.id.localeCompare(b.id));
const step = Math.max(1, Math.floor(entries.length / files));
const picked = entries.filter((_, i) => i % step === 0).filter((_, i) => i % shards === shard);

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const PATTERNS = [/<w:t[ >][^<]*<\/w:t>/g, /<a:t>[^<]*<\/a:t>/g, /<t[ >][^<]*<\/t>/g, /<t>[^<]*<\/t>/g];
const wordsOf = (bytes) => {
  const found = new Set();
  let zip;
  try { zip = unzipSync(bytes); } catch { return found; }
  for (const [name, data] of Object.entries(zip)) {
    if (!/^(word\/(document|header\d*|footer\d*|footnotes|endnotes)|ppt\/(slides|notesSlides)\/[^/]+|xl\/(sharedStrings|worksheets\/[^/]+))\.xml$/.test(name) && !/^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name)) continue;
    const xml = strFromU8(data);
    for (const re of PATTERNS) {
      for (const hit of xml.match(re) || []) {
        const text = decode(hit.replace(/<[^>]+>/g, ''));
        for (const w of text.match(/[\p{L}\p{N}]+/gu) || []) found.add(w.toLowerCase());
      }
    }
  }
  return found;
};
const run = (name, bytes) => {
  const data = bytes.slice();
  return runPipeline({ name, size: data.length, buffer: data.buffer }, nodeEnv);
};

console.error = () => {};
const started = Date.now();
const tally = { files: 0, reads: 0, partial: 0, strict: 0, plainOnly: 0, noSecond: 0 };
const problems = [];
const recalls = [];
for (const entry of picked) {
  if (Date.now() - started > budget) break;
  const name = `${entry.id}.${entry.ext}`;
  const bytes = new Uint8Array(readFileSync(cachePath(entry)));
  const original = wordsOf(bytes);
  tally.files++;
  for (const kind of KINDS) {
    const other = new Uint8Array(readFileSync(cachePath(entries[(entries.indexOf(entry) + 1) % entries.length])));
    const hit = damage(bytes, kind, caseSeed(entry.id, kind, 0), kind === 'concat' ? { other } : null).bytes;
    let result;
    try {
      result = await run(name, hit);
    } catch (error) {
      problems.push(`${entry.id} ${kind} THROW ${String(error.message).slice(0, 60)}`);
      continue;
    }
    tally.reads++;
    if (result.outcome !== 'partial') continue;
    tally.partial++;
    if (!result.extraOutput) { tally.noSecond++; continue; }
    if (!result.offers || result.offers.extra !== 'strict') { tally.plainOnly++; continue; }
    tally.strict++;
    const copy = result.extraOutput;
    const copyBytes = new Uint8Array(copy.bytes);
    const label = `${entry.id} ${kind}`;
    const file = `${entry.id}__${kind}__${copy.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    writeFileSync(join(outDir, file), copyBytes);
    if (!/simplified/i.test(copy.name)) problems.push(`${label} NAME ${copy.name}`);
    const again = await run(copy.name, copyBytes);
    if (again.outcome !== 'noProblems') problems.push(`${label} REREAD ${again.outcome} [${again.findings.map((f) => f.code).join(',')}]`);
    const got = wordsOf(copyBytes);
    const foreign = [...got].filter((w) => !original.has(w));
    if (foreign.length) problems.push(`${label} FOREIGN ${foreign.length} ${JSON.stringify(foreign.slice(0, 4))}`);
    const main = result.output ? wordsOf(new Uint8Array(result.output.bytes)) : new Set();
    const keptOfOriginal = original.size ? [...original].filter((w) => got.has(w)).length / original.size : 1;
    const mainOfOriginal = original.size ? [...original].filter((w) => main.has(w)).length / original.size : 1;
    recalls.push([keptOfOriginal, mainOfOriginal]);
    if (keptOfOriginal + 1e-9 < mainOfOriginal) problems.push(`${label} LESSTEXT strict ${keptOfOriginal.toFixed(2)} main ${mainOfOriginal.toFixed(2)}`);
  }
}
for (const line of problems.slice(0, Number(arg('show', '40')))) console.log(line);
const mean = (i) => recalls.length ? Math.round((recalls.reduce((a, r) => a + r[i], 0) / recalls.length) * 1000) / 1000 : null;
console.log(JSON.stringify({ shard: `${shard}/${shards}`, ...tally, problems: problems.length, meanRecallStrict: mean(0), meanRecallMain: mean(1), outDir }));
process.exit(problems.length ? 1 : 0);
