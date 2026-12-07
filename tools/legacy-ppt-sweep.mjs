import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCfb } from '../js/core/cfb/read.js';
import { readPpt } from '../js/core/legacy/ppt.js';
import { fetchRetry } from './fetch-retry.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const trialsArg = process.argv.find((a) => a.startsWith('--trials='));
const trials = trialsArg ? Math.max(1, Number(trialsArg.slice(9)) || 8) : 8;
const limitArg = process.argv.find((a) => a.startsWith('--files='));
const fileLimit = limitArg ? Math.max(1, Number(limitArg.slice(8)) || 40) : 40;
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7) : null;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const norm = (text) => text.replace(/\s+/g, ' ').trim();

async function fetchFile(entry) {
  const target = join(cacheDir, entry.id);
  if (existsSync(target) && sha256(readFileSync(target)) === entry.sha256) return new Uint8Array(readFileSync(target));
  const response = await fetchRetry(entry.url);
  if (!response.ok) throw new Error(`${entry.id}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== entry.sha256) throw new Error(`${entry.id}: sha256 differs from the pinned value`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(target, bytes);
  return bytes;
}

function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function hurt(stream, kind, next) {
  let bytes = stream.bytes;
  let holes = stream.holes || [];
  if (kind === 'cut') bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
  else if (kind === 'zero') {
    if (bytes.length < 1200) return null;
    const from = Math.floor(next() * (bytes.length - 300));
    const to = Math.min(bytes.length, from + 300 + Math.floor(next() * 6000));
    bytes = bytes.slice();
    bytes.fill(0, from, to);
  } else {
    const from = Math.floor(next() * bytes.length);
    const to = Math.min(bytes.length, from + 1 + Math.floor(next() * (next() < 0.5 ? 64 : 6000)));
    bytes = bytes.slice();
    bytes.fill(0, from, to);
    holes = [...holes, [from, to]];
  }
  return { bytes, holes };
}

function atomTexts(bytes) {
  const out = [];
  const latin = new TextDecoder('windows-1252');
  const wide = new TextDecoder('utf-16le');
  for (let p = 0; p + 8 <= bytes.length; p++) {
    const type = bytes[p + 2] | (bytes[p + 3] << 8);
    if ((bytes[p] & 0xf) !== 0 || (type !== 4000 && type !== 4008)) continue;
    const length = (bytes[p + 4] | (bytes[p + 5] << 8) | (bytes[p + 6] << 16) | (bytes[p + 7] << 24)) >>> 0;
    if (length === 0 || p + 8 + length > bytes.length) continue;
    const slice = bytes.subarray(p + 8, p + 8 + length);
    out.push(type === 4000 ? wide.decode(slice.subarray(0, slice.length - (slice.length % 2))) : latin.decode(slice));
  }
  return out;
}

const linesOf = (result) => result.slides.flatMap((slide) => [slide.title, ...slide.paragraphs]).filter(Boolean).map(norm).filter(Boolean);

const failures = [];
const counts = { files: 0, trials: 0, declared: 0, slowest: 0 };
const UNSURE = new Set(['PPT_SLIDE_LIST_MISSING', 'PPT_SLIDES_PAIRED_BY_ORDER', 'PPT_SLIDES_ADDED']);

const index = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8'));
const entries = index
  .filter((e) => e.healthy && (e.ext === 'ppt' || e.ext === 'pps') && (!only || e.id.includes(only)))
  .sort((a, b) => a.id.localeCompare(b.id))
  .filter((_, i, all) => only || i % Math.max(1, Math.floor(all.length / fileLimit)) === 0)
  .slice(0, only ? 1000 : fileLimit);

for (const entry of entries) {
  try {
    const cfb = readCfb(await fetchFile(entry));
    if (!cfb.ok) continue;
    const stream = cfb.read('PowerPoint Document');
    if (!stream || stream.bytes.length > 4_000_000) continue;
    const plain = readPpt(stream);
    if (plain.findings.some((f) => f.code === 'PPT_ENCRYPTED')) continue;
    counts.files++;
    const baseline = `${linesOf(plain).join(' ')} ${atomTexts(stream.bytes).map(norm).join(' ')}`;
    const id = parseInt(entry.sha256.slice(0, 6), 16);
    for (const [kindIndex, kind] of ['cut', 'hole', 'zero'].entries()) {
      for (let i = 0; i < trials; i++) {
        const seed = id + kindIndex * 100000 + i;
        const hit = hurt(stream, kind, random(seed));
        if (!hit) continue;
        const t0 = performance.now();
        const result = readPpt(hit);
        const ms = Math.round(performance.now() - t0);
        if (ms > counts.slowest) counts.slowest = ms;
        counts.trials++;
        if (result.findings.some((f) => UNSURE.has(f.code))) {
          counts.declared++;
          continue;
        }
        for (const line of linesOf(result)) {
          if (!baseline.includes(line)) {
            failures.push({ group: `${entry.id} ${kind}`, text: `${entry.id} ${kind} ${seed}: ${JSON.stringify(line.slice(0, 70))} is not text the undamaged file holds [${result.findings.map((f) => f.code).join(',') || 'no finding'}]` });
            break;
          }
        }
      }
    }
  } catch (error) {
    failures.push({ group: entry.id, text: `${entry.id}: ${String(error && error.message ? error.message : error).slice(0, 200)}` });
  }
}

console.log(JSON.stringify({ ...counts, failures: failures.length }));
if (failures.length > 0) {
  const groups = new Map();
  for (const f of failures) {
    const g = groups.get(f.group) || { count: 0, text: f.text };
    g.count++;
    groups.set(f.group, g);
  }
  for (const g of [...groups.values()].slice(0, 40)) console.log(`${g.count}x ${g.text}`);
  process.exit(1);
}
