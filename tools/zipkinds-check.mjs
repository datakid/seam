import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyZipKind, ZIP_KINDS } from '../js/core/zipkinds.js';
import { damage, KINDS, caseSeed } from './damage.mjs';
import { fetchRetry } from './fetch-retry.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'zipkinds');
const SHA = '52401ba0d834014c098a60873f24022ee401df3f';
const BASE = `https://raw.githubusercontent.com/apache/poi/${SHA}/`;

const HEALTHY = [
  ['test-data/spreadsheet/51519.xlsb', '53ebff181db309ae9b602780591836515678db7590aeb59942f9c3348fe61192'],
  ['test-data/spreadsheet/62815.xlsb', '2c1da74896f383b8cb33cb128bfeef20783572b81ca48410229bb098ac5c3565'],
  ['test-data/spreadsheet/Simple.xlsb', '41b0c82bfa682f968d69e05e23137232d6c89ea4f24439786f0b779be319929b'],
  ['test-data/spreadsheet/WithTextBox.xlsb', '019fcd1672d45d557fcc4e2de334c8685a49c07c132075a3618c83db832f08b4'],
  ['test-data/spreadsheet/bug66682.xlsb', '490f0430a6bd44bdf697c7a41a898bce632ce2b775797c3b8c1517764c0900b3'],
  ['test-data/spreadsheet/comments.xlsb', 'd22daaebbc2a18d29cc3d6f1bb257cad1d880a32311a7def0b288f795b6340d6'],
  ['test-data/spreadsheet/date.xlsb', 'fbb969989aabed2e057b2ddfc4cfd10ef1f6ebe9b7697c3755283515158d5b09'],
  ['test-data/spreadsheet/hyperlink.xlsb', '6675f4bde45d1291e1d56783b7abe2857f56837ca674c7877dfc125fb49a4724'],
  ['test-data/spreadsheet/sample.xlsb', '8cf995ace93f9d0e3bf34b6bdb1355ff46db2d418f6f3fb7943fdc4ca1db4d1b'],
  ['test-data/spreadsheet/testVarious.xlsb', '8c600e97d719b0266dcfb49c1872feb8d10c6ed12bc768ff16ace7dae555ebfc'],
  ['test-data/diagram/60489.vsdx', '15494702ecb5554c1dfaee2c09ac35e2ea656e2eed7ba4ba0cf1039e6125fbe1'],
  ['test-data/diagram/60973.vsdx', 'c61ca252ea251262f81b18fb0e461c50797bf4b148b2c01448792447ada51f03'],
  ['test-data/diagram/SimpleMacro.vsdm', 'c2ce0edb7d5b53b536af1937068b347817489193de6ae11ae4e51dc8e69447fc'],
  ['test-data/diagram/github260.vsdx', 'cdad6713023d8bc4e66461d0083a3c6c12a90f0a85228906387ddafd57e60739'],
  ['test-data/diagram/test.vsdx', '558c09c518848c98a815c9684f511d5260585fa0c893f2d570b6284d6a9b29a8'],
  ['test-data/diagram/test_text_extraction.vsdx', '5a5117a6c41313a6e7253689d7ae09c7e46bfbb958a670f60f7f5d0bbaef27f9']
];

const FUZZ = [
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-4513310052515840.vsdx', 'daed9bff15201f0f9519f00744d13265668f00a4efe01e4d97f11576f5920521'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-5026516754628608.vsdx', '38276cd2174855bd9cd4c2ae144c4c00870f1a23a4d8e537798e3ade288d0772'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-5313947071217664.vsdx', '8042ce8d7807bdac4cb990ce85f5e5e961c06e97f862663e9279c0b0fb2c9654'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-5492358185353216.vsdx', '177bda10883591cf814c9ebf29d9a4f787e69730290d2507d2e055709d2581fa'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-5842659694215168.vsdx', 'bcacf7e33a197c2806c349eae70be9b3bde0e3f5cea526811a9560c6e1488937'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-5981064948219904.vsdx', '2af0104ca75d5789b940876c06184f6c457d64b6589b15b5b6641b6af12f7874'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-6312416206454784.vsdx', '31da22e69f7f7cf39b745fd750af44384932f2c2d7166c4dfe26435fd5054efc'],
  ['test-data/diagram/clusterfuzz-testcase-minimized-POIVisioFuzzer-6358126418591744.vsdx', 'aa9b781bc9adccef6e8b17872143446a1f5cbb732d29ec8b58a4118109f8d9b1']
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
}

const env = { isWellFormed: async (text) => wellFormed(text), progress: () => {} };
const failures = [];
const fail = (where, what) => failures.push(`${where}: ${what}`);

async function fetchFile([path, hash]) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const target = join(cacheDir, name);
  if (existsSync(target) && sha256(readFileSync(target)) === hash) return { name, bytes: new Uint8Array(readFileSync(target)) };
  const response = await fetchRetry(BASE + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== hash) throw new Error(`${path}: sha256 differs from the pinned value`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(target, bytes);
  return { name, bytes };
}

async function run(name, bytes) {
  const copy = bytes.slice();
  return runPipeline({ name, size: copy.length, buffer: copy.buffer }, env);
}

const extOf = (name) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

function typeLookup(files) {
  const text = strFromU8(files['[Content_Types].xml']);
  const defaults = {};
  const overrides = {};
  for (const m of text.matchAll(/<Default\s+[^>]*?Extension="([^"]+)"[^>]*?ContentType="([^"]+)"/g)) defaults[m[1].toLowerCase()] = m[2];
  for (const m of text.matchAll(/<Override\s+[^>]*?PartName="([^"]+)"[^>]*?ContentType="([^"]+)"/g)) overrides[m[1].replace(/^\//, '').toLowerCase()] = m[2];
  return (name) => overrides[name.toLowerCase()] || defaults[extOf(name)] || null;
}

function rootRels(files) {
  return [...strFromU8(files['_rels/.rels']).matchAll(/Type="([^"]+)"[^>]*?Target="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`).sort();
}

async function structural(where, result, key) {
  if (!result.output) return;
  const verdict = await verifyZipKind(new Uint8Array(result.output.bytes), env, ZIP_KINDS[key]);
  if (!verdict.ok) fail(where, `output fails verification ${JSON.stringify(verdict.failed)}`);
}

function binaryPartsHold(where, original, result) {
  if (!result.output) return;
  const out = unzipSync(new Uint8Array(result.output.bytes));
  for (const [name, data] of Object.entries(original)) {
    if (/\.(xml|rels|vml)$/i.test(name) || !out[name]) continue;
    const got = out[name];
    const same = got.length <= data.length && got.every((value, i) => value === data[i]);
    const codes = result.findings.map((f) => f.code);
    const told = ['partial', 'salvaged'].includes(result.outcome) && codes.some((code) => code.startsWith('ZIP_ENTRY_'));
    if (!same && !told) fail(where, `${name} differs from the original without a loss being reported (${result.outcome}: ${[...new Set(codes)].join(',')})`);
  }
}

const counts = { files: 0, healthy: 0, rebuilt: 0, lab: 0, labOutputs: 0, fuzz: 0 };
const outcomes = {};

for (const entry of HEALTHY) {
  const { name, bytes } = await fetchFile(entry);
  const key = extOf(name);
  counts.files++;
  const healthy = await run(name, bytes);
  counts.healthy++;
  if (healthy.outcome !== 'noProblems') fail(name, `healthy file is ${healthy.outcome}: ${healthy.findings.map((f) => f.code).join(',')}`);
  if (healthy.detected.kind !== key) fail(name, `detected as ${healthy.detected.kind}`);
  if (healthy.output) fail(name, 'a healthy file produced an output');

  const original = unzipSync(bytes);
  const was = typeLookup(original);
  for (const drop of [['[Content_Types].xml'], ['_rels/.rels'], ['[Content_Types].xml', '_rels/.rels']]) {
    const cut = { ...original };
    for (const part of drop) delete cut[part];
    const packed = zipSync(cut);
    const result = await run(name, packed);
    const where = `${name} without ${drop.join(' and ')}`;
    counts.rebuilt++;
    if (result.outcome !== 'repaired' || !result.output) {
      fail(where, `expected a repair with an output, got ${result.outcome}`);
      continue;
    }
    const fixed = unzipSync(new Uint8Array(result.output.bytes));
    const now = typeLookup(fixed);
    const wrong = Object.keys(original).filter((part) => part !== '[Content_Types].xml' && was(part) !== now(part));
    if (wrong.length > 0) fail(where, `types differ for ${wrong.slice(0, 3).map((part) => `${part} ${was(part)} -> ${now(part)}`).join('; ')}`);
    if (drop.includes('_rels/.rels')) {
      const want = rootRels(original);
      const got = rootRels(fixed);
      const missing = want.filter((line) => !got.includes(line));
      if (missing.length > 0) fail(where, `root relationships lost ${missing.join('; ')}`);
    }
    for (const [part, data] of Object.entries(original)) {
      if (part === '[Content_Types].xml' || part === '_rels/.rels') continue;
      if (!fixed[part] || fixed[part].length !== data.length || !fixed[part].every((value, i) => value === data[i])) fail(where, `${part} changed`);
    }
    await structural(where, result, key);
  }

  for (const kind of KINDS) {
    for (let i = 0; i < 2; i++) {
      const id = `${name} ${kind} ${i}`;
      const options = kind === 'concat' ? { other: bytes } : null;
      let result;
      let damaged;
      try {
        damaged = damage(bytes, kind, caseSeed(name, kind, i), options).bytes;
        result = await run(name, damaged);
      } catch (error) {
        fail(id, `threw ${error && error.message}`);
        continue;
      }
      if (result.outcome === 'noProblems') {
        let parts = null;
        try { parts = unzipSync(damaged); } catch { parts = null; }
        const names = Object.keys(original);
        const same = parts !== null && names.length === Object.keys(parts).length && names.every((part) => parts[part] && parts[part].length === original[part].length && parts[part].every((value, at) => value === original[part][at]));
        if (!same) fail(id, 'No problems found for a file whose parts differ from the original');
      }
      counts.lab++;
      outcomes[result.outcome] = (outcomes[result.outcome] || 0) + 1;
      if (result.findings.some((f) => f.code === 'INTERNAL_ERROR')) fail(id, 'internal error');
      if (result.output) {
        counts.labOutputs++;
        await structural(id, result, ZIP_KINDS[result.output.name.split('.').pop()] ? result.output.name.split('.').pop() : key);
        binaryPartsHold(id, original, result);
      }
    }
  }
}

for (const entry of FUZZ) {
  const { name, bytes } = await fetchFile(entry);
  counts.fuzz++;
  let result;
  try {
    result = await run(name, bytes);
  } catch (error) {
    fail(name, `threw ${error && error.message}`);
    continue;
  }
  if (result.findings.some((f) => f.code === 'INTERNAL_ERROR')) fail(name, 'internal error');
  if (result.output) await structural(name, result, 'vsdx');
}

console.log(JSON.stringify({ ...counts, labOutcomes: outcomes, failures: failures.length }));
if (failures.length > 0) {
  for (const line of failures.slice(0, 40)) console.log(line);
  process.exit(1);
}
