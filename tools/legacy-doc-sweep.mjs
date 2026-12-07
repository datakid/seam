import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCfb } from '../js/core/cfb/read.js';
import { readDoc } from '../js/core/legacy/doc.js';
import { fetchRetry } from './fetch-retry.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'doc-sweep');
const trialsArg = process.argv.find((a) => a.startsWith('--trials='));
const trials = trialsArg ? Math.max(1, Number(trialsArg.slice(9)) || 12) : 12;
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7) : null;

const FILES = [
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww8/pass/fdo66692-2.doc', '108e6436a6679d4b8f58ecc021af6f782a628ffdaba2e1182a71a2fdfb52e76d'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/doc/data/bookmark-delete-redline.doc', 'f8c19b5712e12244af5e243ab6b996af6bc32193dad208948a155c4a4d5bb3dd'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/layout/data/floattable-then-table.doc', 'ce5ce0304d4c8fe20822d9a3dd6429db3d946de01f984540e673d27869b60911'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/cjk/data/tdf118564.doc', 'e0eade3089c6ba3319f88fb6e53a38f2a165c0183b183f38829dcea3b5264898'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/globalfilter/data/skipimages.doc', '01760503385e413d1bfcc6ebbcebb195220523af91d36ee49be5c97e8920e164'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/odfexport/data/tdf122452.doc', '0c0a67af44dee2d6901f901e1b84736dea0ec194a526888111ba822184256154'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/ooxmlexport/data/bnc581614.doc', 'b03e5e3ded0cb1fc4fe7068644274d2f66d23fed60c136394af4f73d93947cb1'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/ww8export/data/fdo68963.doc', 'ed1530d16e6571759df77be5a7661fdb2c39a3ceedba9657cc180e98638685ca'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug33519.doc', '3dd9b35fdafd540c29c87ab480d4b019f9b69dea7499df4172a35bc45c40d1e2'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/ob_is.doc', '569aa2afad2dc72e932eb351f8b2250dc5646a3f4585c148f84d338dce38dc5c'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/rasp.doc', '9c8301e6e9594514f63dcdcac3bb93a4614afdb5efa65b14843860350d5e48e8'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww6/pass/ooo17498-1.doc', '6f1fdcb2940b04a9d6c4442b19be677f32506c28f14c1b52531165548cc8e5fa'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww6/pass/ooo17498-2.doc', '6ad3316ed40bfde9b43ff584673d4768adabe77d6587db3f124063645fbeafb9'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww6/pass/ooo17498-3.doc', '1bd151ffe9d0b1416c3dc4bb6f45d8c22d868c30669f005240cd37090dac8857'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww6/pass/ooo17498-4.doc', 'eded7359bf03b29498869aa170ba2fdd97967caccad1514024812de7bc18c517'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/core/data/ww6/pass/ooo8726-1.doc', '5b37047e27d90c10ae95966d850899a4ae10c88e178d5d2f42a68e8895f8cf08'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/ww8export/data/tdf150197_anlv2ListFormat.doc', '1ec87d2069c7a1975795dd08cad810a09e1225e8700e7431665f0504f97a4743'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/sw/qa/extras/ww8export/data/tdf59896.doc', '0b6cd5d0304e8397263e194671772d32d412798c00808f6661de6d26fa449b8b'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/52117.doc', '39dc33af3d370cb9ad5f1742298c5d657e8ed65d4c2251e789a38172e51735ff'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/57843.doc', '07fffee18c806f844f52a0a5ecd668097f180257900c91a6dc1a15e9165cbf83'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug49933.doc', '9c2ffbdbbdc98d210640744cf70cc72836bb4df7a7c50f612c1a95360d51f6ed'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug50955.doc', '59e1c7117b8038e570ee12589abcf9b9a9652819ca201b95be7e0aeaf2a9d19f'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug51944.doc', '9e9ba722afe708c936f20252525fea0817f6b1026c008ea9786a242f69a7ca19'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug60936.doc', 'c66189b6abfe51d605c55de7d9358d0f8d7f10477271b81a9a3ed1be270445e1'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug60942.doc', '6455da23aa1cdece9a7416b934a4d193290d028b3fcae62056dbb60cda3131da'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug60942b.doc', '183379e7c855aeed2c496f1170e4e2bec16bfde9fddc49ae0fa14f765947430f'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Word6.doc', '58ea3347378e85e7c8d19ad64e74ad533b2f51b30f047594b434f380712f8b50'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Word6_sections2.doc', 'd1fa9699291b09ede96267581629125417db2048ddf78361b5d5c9641de7aa7a'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Word95.doc', 'a7b9557e917daf29cfee6baaa90226fbfa7900ffa05cc35bdc03aafdefef5789'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/PasswordProtected.doc', '863d2216a6f5bb4cec0ea4131a05ae0822dbce347e2940155ef638c6d64935fe'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/password_password_cryptoapi.doc', 'f2d0dc59ad7ec2356695ad5dc550057052a4017d5f1eb46e887297f5089896fb'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/password_tika_binaryrc4.doc', '9231e724bb17a2e5f74815728d90b06e15684cf5fb2443a6fa24deebd33be952'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug50936_3.doc', '0b67898da842acf53824eb6fb025da7701d7a307ff478e6714ce5f7ccc546c39'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug47958.doc', '7d4aca2632ca8cd66401229f6cadb7813f6859bccc43d9e948b374263ebbc867'],
  ['https://raw.githubusercontent.com/LibreOffice/core/2e885d0bda9bc4ee9f3bde51905c4a7820b01f06/chart2/qa/extras/data/doc/chart.doc', '98f11a4b9f123738d4393fb9d5eeb10cb3234b77b93aff0a491d67eb2196f485'],
  ['https://raw.githubusercontent.com/apache/poi/47dcff769bb395034dddfd59c4609659b6dbc6a4/test-data/document/Bug61268.doc', '24b47ad892871c80495c64b440c24200dbcaa16c367faf780aec43e3bf8ddae6']
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const flat = (paragraphs) => paragraphs.map((p) => (typeof p === 'string' ? p : p.text)).join(' ').replace(/\s+/g, ' ');

async function fetchFile(url, hash) {
  const target = join(cacheDir, `${hash.slice(0, 12)}-${url.slice(url.lastIndexOf('/') + 1)}`);
  if (existsSync(target) && sha256(readFileSync(target)) === hash) return new Uint8Array(readFileSync(target));
  const response = await fetchRetry(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== hash) throw new Error(`${url}: sha256 differs from the pinned value`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(target, bytes);
  return bytes;
}

function find(cfb, name) {
  const entry = cfb.find(name) || cfb.orphans.find((o) => o.name.toUpperCase() === name.toUpperCase());
  return entry ? cfb.read(entry) : null;
}

function streamsOf(bytes) {
  const cfb = readCfb(bytes);
  if (!cfb.ok) return null;
  const word = find(cfb, 'WordDocument');
  if (!word) return null;
  return { word, '0Table': find(cfb, '0Table'), '1Table': find(cfb, '1Table') };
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

const failures = [];
const counts = { files: 0, trials: 0, declared: 0, slowest: 0 };
const UNSURE = new Set(['DOC_CODEPAGE_GUESSED', 'DOC_TEXT_SCANNED']);
const fail = (group, text) => failures.push({ group, text });

function sweep(name, streams, baseline, target, kind, seed) {
  const stream = streams[target];
  if (!stream) return;
  const hit = hurt(stream, kind, random(seed));
  if (!hit) return;
  const input = { ...streams, [target]: hit };
  const group = `${name} ${target} ${kind}`;
  const t0 = performance.now();
  const result = readDoc(input);
  const ms = Math.round(performance.now() - t0);
  if (ms > counts.slowest) counts.slowest = ms;
  counts.trials++;
  if (result.findings.some((f) => UNSURE.has(f.code))) {
    counts.declared++;
    return;
  }
  for (const p of result.paragraphs) {
    const text = (typeof p === 'string' ? p : p.text).replace(/\s+/g, ' ').trim();
    if (!baseline.includes(text)) {
      fail(group, `${group} ${seed}: ${JSON.stringify(text.slice(0, 70))} is not text the undamaged file holds`);
      break;
    }
  }
}

for (const [url, hash] of FILES) {
  const name = url.slice(url.lastIndexOf('/') + 1);
  if (only && !name.includes(only)) continue;
  try {
    const streams = streamsOf(await fetchFile(url, hash));
    if (!streams || streams.word.bytes.length > 3_000_000) continue;
    counts.files++;
    const plain = readDoc(streams);
    if (plain.status === 'encrypted') continue;
    const baseline = `${flat(plain.paragraphs)} ${flat(readDoc(streams, { everything: true }).paragraphs)} ${flat(readDoc(streams, { everything: true, codes: false }).paragraphs)}`;
    const id = parseInt(hash.slice(0, 6), 16);
    for (const target of ['word', '0Table', '1Table']) {
      for (const [index, kind] of ['cut', 'hole', 'zero'].entries()) {
        for (let i = 0; i < trials; i++) sweep(name, streams, baseline, target, kind, id + index * 100000 + i);
      }
    }
  } catch (error) {
    fail(name, `${name}: ${String(error && error.message ? error.message : error).slice(0, 200)}`);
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
  for (const g of [...groups.values()].slice(0, 60)) console.log(`${g.count}x ${g.text}`);
  process.exit(1);
}
