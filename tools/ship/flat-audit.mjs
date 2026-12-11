import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage, caseSeed, KINDS } from '../damage.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { inputFor } from '../../tests/support/reach/odf-build.mjs';
import { arg, root } from './fetch.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const dir = join(root, 'corpus', 'cache', 'reach', 'flat-audit');
const source = join(root, 'corpus', 'cache', 'reach', 'odf-audit');
const [shard, shards] = arg('shard', '0/1').split('/').map(Number);
const budget = Number(arg('seconds', '240')) * 1000;

if (!existsSync(dir) || arg('build', '') === 'yes') {
  mkdirSync(dir, { recursive: true });
  for (const [from, to] of [['odt', 'fodt'], ['ods', 'fods'], ['odp', 'fodp'], ['odg', 'fodg']]) {
    const names = readdirSync(source).filter((n) => n.endsWith('.' + from) && readFileSync(join(source, n)).length < 200000).sort().slice(0, 20);
    if (names.length) spawnSync('soffice', ['--headless', '--convert-to', to, '--outdir', dir, ...names.map((n) => join(source, n))], { stdio: 'ignore', timeout: 200000 });
  }
}

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const nodesOf = (xml) => xml.replace(/<[^>]+>/g, '\u0001').split('\u0001').map(decode).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
const squash = (text) => text.replace(/\s+/g, '');
const wellFormed = (text) => {
  let ok = true;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
};
const bodyOf = (text) => {
  const from = text.indexOf('<office:body');
  const to = text.lastIndexOf('</office:body>');
  return from >= 0 && to > from ? text.slice(from, to) : text;
};
const textOfOutput = (out) => {
  if (/\.fod[a-z]$/.test(out.name)) return strFromU8(out.bytes);
  try { return strFromU8(unzipSync(out.bytes)['content.xml'] || new Uint8Array()); } catch { return ''; }
};

const files = readdirSync(dir).filter((n) => /\.fod[a-z]$/.test(n)).sort().filter((_, i) => i % shards === shard);
const started = Date.now();
const outcomes = {};
const bad = [];
let healthyBad = 0;
let reads = 0;
let outputs = 0;
let done = 0;
let slowest = 0;
for (const name of files) {
  if (Date.now() - started > budget) break;
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  const bodyNodes = nodesOf(bodyOf(strFromU8(bytes))).map(squash).filter((n) => n && n !== '???' && n !== '<number>');
  const originalNodes = nodesOf(strFromU8(bytes)).map(squash).filter((n) => n && n !== '???' && n !== '<number>');
  const original = originalNodes.join('');
  const clean = await runPipeline(inputFor(bytes.slice(), name), nodeEnv);
  if (clean.outcome !== 'noProblems') {
    healthyBad++;
    bad.push(`${name} HEALTHY ${clean.outcome} [${clean.findings.map((f) => f.code).join(',')}]`);
  }
  done++;
  for (const kind of KINDS) {
    let data;
    try {
      const other = bytes.slice().reverse();
      data = damage(bytes, kind, caseSeed(name, kind, 0), kind === 'concat' ? { other } : null).bytes;
    } catch {
      continue;
    }
    const t0 = performance.now();
    let result;
    try {
      result = await runPipeline(inputFor(data.slice(), name), nodeEnv);
    } catch (error) {
      bad.push(`${name} ${kind} THROW ${String(error.message).slice(0, 60)}`);
      continue;
    }
    slowest = Math.max(slowest, Math.round(performance.now() - t0));
    reads++;
    outcomes[result.outcome] = (outcomes[result.outcome] || 0) + 1;
    if (!result.output) {
      if (result.outcome === 'noProblems') {
        const kept = new Set(nodesOf(strFromU8(data)).map(squash));
        const lost = bodyNodes.filter((n) => !kept.has(n)).length;
        if (lost) bad.push(`${name} ${kind} noProblems LOST ${lost} of ${bodyNodes.length} body text nodes`);
      }
      continue;
    }
    outputs++;
    const out = { name: result.output.name, bytes: new Uint8Array(result.output.bytes) };
    const codes = result.findings.map((f) => f.code).join(',');
    if (/\.fod[a-z]$/.test(out.name) && !wellFormed(strFromU8(out.bytes))) bad.push(`${name} ${kind} ${result.outcome} NOT WELL FORMED [${codes}]`);
    const again = await runPipeline(inputFor(out.bytes.slice(), out.name), nodeEnv);
    if (again.outcome !== 'noProblems') bad.push(`${name} ${kind} ${result.outcome} SECOND PASS ${again.outcome} [${again.findings.map((f) => f.code).join(',')}]`);
    if (result.outcome === 'repaired') {
      const kept = new Set(nodesOf(textOfOutput(out)).map(squash));
      const lost = bodyNodes.filter((n) => !kept.has(n)).length;
      if (lost) bad.push(`${name} ${kind} repaired LOST ${lost} of ${bodyNodes.length} body text nodes [${codes}]`);
    }
    for (const node of nodesOf(textOfOutput(out))) {
      if (node === '???' || node === '<number>') continue;
      if (!original.includes(squash(node))) {
        bad.push(`${name} ${kind} ${result.outcome} FOREIGN ${JSON.stringify(node.slice(0, 50))} [${codes}]`);
        break;
      }
    }
  }
}
for (const line of bad.slice(0, Number(arg('show', '40')))) console.log(line);
console.log(JSON.stringify({ shard: `${shard}/${shards}`, files: done, of: files.length, healthyBad, reads, outputs, slowest, outcomes, bad: bad.length }));
process.exit(bad.length ? 1 : 0);
