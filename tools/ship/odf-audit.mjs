import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { damage } from '../damage.mjs';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { inputFor } from '../../tests/support/reach/odf-build.mjs';
import { arg, fetchPinned, root } from './fetch.mjs';

const seeds = Number(arg('seeds', 1));
const count = Number(arg('files', 120));
const dir = join(root, 'corpus', 'cache', 'reach', 'odf-audit');
const all = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'odf.json'), 'utf8'))
  .filter((e) => e.healthy && e.bytes < 120000 && ['odt', 'ods', 'odp', 'odg'].includes(e.ext))
  .sort((a, b) => a.id.localeCompare(b.id));
const step = Math.max(1, Math.floor(all.length / count));
await fetchPinned(all.filter((_, i) => i % step === 0).slice(0, count), dir);

const kinds = ['truncate', 'zero512', 'zero4096', 'losttail', 'dropblock', 'bitflip', 'crlf', 'insert'];
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const nodesOf = (xml) => xml.replace(/<[^>]+>/g, '\u0001').split('\u0001').map(decode).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
const part = (bytes, name) => {
  try {
    const zip = unzipSync(bytes);
    return zip[name] ? strFromU8(zip[name]) : null;
  } catch {
    return null;
  }
};
const everyXml = (bytes) => {
  try {
    const zip = unzipSync(bytes);
    return Object.keys(zip).filter((n) => n.endsWith('.xml')).map((n) => strFromU8(zip[n])).join('<x/>');
  } catch {
    return '';
  }
};

let files = 0;
let reads = 0;
let outputs = 0;
let slowest = 0;
const outcomes = {};
const bad = [];
const started = Date.now();
for (const name of readdirSync(dir).sort()) {
  if (Date.now() - started > 200000) break;
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  if (!part(bytes, 'content.xml')) continue;
  const original = nodesOf(everyXml(bytes)).join('').replace(/\s+/g, '');
  files++;
  for (const kind of kinds) {
    for (let seed = 1; seed <= seeds; seed++) {
      let hit;
      try {
        hit = damage(bytes, kind, seed * 7919 + name.length);
      } catch {
        continue;
      }
      const data = hit && hit.bytes ? hit.bytes : hit;
      if (!(data instanceof Uint8Array)) continue;
      const t0 = performance.now();
      let result;
      try {
        result = await runPipeline(inputFor(data, name), nodeEnv);
      } catch (error) {
        bad.push(`${name} ${kind} ${seed} THROW ${String(error.message).slice(0, 60)}`);
        continue;
      }
      slowest = Math.max(slowest, Math.round(performance.now() - t0));
      reads++;
      outcomes[result.outcome] = (outcomes[result.outcome] || 0) + 1;
      if (!result.output) continue;
      outputs++;
      const content = part(result.output.bytes, 'content.xml');
      if (!content) continue;
      for (const node of nodesOf(content)) {
        if (node === '???' || node === '<number>') continue;
        if (!original.includes(node.replace(/\s+/g, ''))) {
          bad.push(`${name} ${kind} ${seed} ${result.outcome} ${JSON.stringify(node.slice(0, 50))} [${result.findings.map((f) => f.code).join(',')}]`);
          break;
        }
      }
    }
  }
}
console.log(JSON.stringify({ files, reads, outputs, slowest, outcomes, bad: bad.length }));
for (const line of bad.slice(0, 20)) console.log(line);
process.exit(bad.length ? 1 : 0);
