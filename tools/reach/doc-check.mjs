import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { readCfb } from '../../js/core/cfb/read.js';
import { readDoc, DOC_CODES } from '../../js/core/legacy/doc.js';
import { recall } from '../text-extract.mjs';
import { docxTokens } from './legacy-text.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cacheDir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const args = process.argv.slice(2);
const everything = args.includes('--all');
const trialsArg = args.find((a) => a.startsWith('--trials='));
const trials = trialsArg ? Math.max(1, Number(trialsArg.slice(9)) || 12) : 12;
const refArg = args.find((a) => a.startsWith('--ref='));
const refDir = refArg ? resolve(refArg.slice(6)) : null;
const printArg = args.find((a) => a.startsWith('--print='));

const STATUSES = new Set(['ok', 'empty', 'encrypted', 'unreadable']);
const MODES = new Set(['pieces', 'word6', 'fixed', 'scan', 'table', null]);

const PINNED = [
  ['libreoffice-svx_qa_unit_data_tdf124029_Arc_position.doc', {"status":"ok","mode":"pieces","chars":118,"paragraphs":3,"dump":"8a53df166136568b9ac9edc8cebccffa06e7e6a7270afffed788931de535c230","recall":1}],
  ['libreoffice-sw_qa_core_data_ww8_pass_fdo66692-2.doc', {"status":"ok","mode":"pieces","chars":1087,"paragraphs":72,"dump":"d1d872c6d5d3bde7f774ff760a30be1542d6a578cefac713087317dc53509834","recall":1}],
  ['libreoffice-sw_qa_core_data_ww8_pass_hang-6.doc', {"status":"ok","mode":"pieces","chars":2069,"paragraphs":64,"dump":"3b3822043885f2c48c22ed58edf63e4c76f5fea04a5f8b331c8c18dc92c5c00f","recall":1}],
  ['libreoffice-sw_qa_extras_ww8export_data_tdf74328.doc', {"status":"ok","mode":"pieces","chars":17379,"paragraphs":9,"dump":"0c25b6c7100aa14ceb7d7db5b0016374abb53eee55089220bd3b68747113c2af","recall":1}],
  ['libreoffice-sw_qa_extras_ww8export_data_tdf138345_paraCharHighlight.doc', {"status":"ok","mode":"pieces","chars":359,"paragraphs":9,"dump":"d39da30dcca1d239c4345d6889540a1057dd07956157e3a0508a03c0b5e0bef9","recall":1}],
  ['poi-document_pictures_escher.doc', {"status":"ok","mode":"pieces","chars":838,"paragraphs":11,"dump":"294d0d6a411f5533da652ddbf3c74e9f3d1e93223bfb0b99015594f94cc97118","recall":1}],
  ['poi-document_Bug45877.doc', {"status":"ok","mode":"pieces","chars":800,"paragraphs":13,"dump":"97238442987697464df699c76b83656766a21523c8410a1aaac43bcbd29b677b","recall":1}],
  ['poi-document_Bug46817.doc', {"status":"ok","mode":"pieces","chars":1327,"paragraphs":50,"dump":"7935770fd292947edc5ade0a9ee9b02931c8bc7f9bbe148ba221d153efd688ec","recall":1}],
  ['poi-document_Bug51944.doc', {"status":"ok","mode":"pieces","chars":3281,"paragraphs":68,"dump":"901af49e940ef8e2dcc51a45091bed40e927d9b031dd75edae7437e4f6f6d421","recall":0.994}],
  ['libreoffice-sw_qa_extras_ww8export_data_tdf59896.doc', {"status":"ok","mode":"word6","chars":3865,"paragraphs":90,"dump":"8de66b4269d5f8d7b63cb73b4074b8207939e1265f7ea7e6998ac1793db4d9e7","recall":1}],
  ['poi-document_52117.doc', {"status":"ok","mode":"word6","chars":560,"paragraphs":20,"dump":"4384ceb29812aa4e4fa01e972b09f10e4bf5accc4909f05ac57e8f2924e45c58","recall":1}],
  ['poi-document_57843.doc', {"status":"ok","mode":"word6","chars":2523,"paragraphs":35,"dump":"7e14596b7f28b3ad1eb004dac1af17cbeb5ce9aeaf2893610ac8d9fcdc93f504","recall":1}],
  ['poi-document_Bug49933.doc', {"status":"ok","mode":"word6","chars":2995,"paragraphs":231,"dump":"fcdb36e981aa5cb557813addd8bac10d0df65554dfd0fc50b2dfb1b669730841","recall":1}],
  ['poi-document_footnote.doc', {"status":"ok","mode":"pieces","chars":46,"paragraphs":5,"dump":"7dd2b6e1ba51422eaf119c70821d686c506e242d1f8ba1a638b9b3e17ae9e28d","recall":0.5}],
  ['libreoffice-sw_qa_extras_ww8export_data_tdf79639.doc', {"status":"ok","mode":"pieces","chars":21,"paragraphs":7,"dump":"0b39804fb4e29747c360b9ea88ace819dcb45428f5f63336f4914550fd2db753","recall":1}],
  ['libreoffice-sw_qa_core_data_ww8_pass_ofz19065.doc', {"status":"ok","mode":"fixed","chars":666,"paragraphs":36,"dump":"f7a42caa2a37264cf81711392540ca66eeaf308e0176cb19821f93856f8f6861","recall":0.415}],
  ['libreoffice-sw_qa_core_data_ww8_pass_hang-8.doc', {"status":"ok","mode":"scan","chars":4966,"paragraphs":55,"dump":"fbe699d94706d2f4b02ce601a0b5ec5e4580ed81070793f3feb32971e714330a","recall":0.695}],
  ['poi-document_PasswordProtected.doc', {"status":"encrypted","mode":null,"chars":0,"paragraphs":0,"dump":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","recall":null}],
  ['poi-document_password_tika_binaryrc4.doc', {"status":"encrypted","mode":null,"chars":0,"paragraphs":0,"dump":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","recall":null}],
  ['libreoffice-sw_qa_core_data_ww6_pass_hang-1.doc', {"status":"ok","mode":"word6","chars":1419,"paragraphs":19,"dump":"0cb56fed0c9709a18e93af06c76c3cb942d075c56bfcb50bef28c74d6bade080","recall":0.958}],
  ['libreoffice-sw_qa_extras_cjk_data_cjklist30.doc', {"status":"ok","mode":"pieces","chars":420,"paragraphs":20,"dump":"e5188dd7acfb17f7b62606e9bb79688a0ad06a7351e7f2fca6c4b3250374ed94","recall":0.75}],
  ['libreoffice-sw_qa_core_data_ww6_pass_ofz-trailingpara.doc', {"status":"ok","mode":"word6","chars":2228,"paragraphs":542,"dump":"22c16267bea584c7859cb243775916234d8d649604895c010a581ff9fffe9915","recall":1}],
  ['libreoffice-sw_qa_core_data_ww6_pass_ooo17498-1.doc', {"status":"ok","mode":"word6","chars":180,"paragraphs":15,"dump":"f081e4cf0e2bf722bc94bc60bcec884da62c297b8f4b6caa4f8ac7ea0e7328e6","recall":1}],
  ['libreoffice-sw_qa_core_data_ww6_pass_ooo17498-2.doc', {"status":"ok","mode":"word6","chars":145,"paragraphs":5,"dump":"bca5c3d9920dc5c6d5ed631ef7263f8b623413d1afd8df39672e0b6906f0d1b6","recall":1}],
  ['libreoffice-sw_qa_core_data_ww6_pass_ooo17498-3.doc', {"status":"ok","mode":"word6","chars":91,"paragraphs":5,"dump":"04cab5143cf46eaeabde05d4346a3f47641b4b2767ca573fea411152fda2a48f","recall":1}],
  ['libreoffice-sw_qa_core_data_ww6_pass_ooo17498-4.doc', {"status":"ok","mode":"word6","chars":111,"paragraphs":5,"dump":"85df70a79700a9967673c9b5fee0840754575c14512fba9be1da5d1d4ed640de","recall":1}]
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => e.ext === 'doc' || e.ext === 'dot');
const byId = new Map(entries.map((e) => [e.id, e]));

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
const counts = { notWord: 0, files: 0, salvaged: 0, failed: 0, notSupported: 0, packages: 0, truncations: 0, holes: 0, invented: 0, declared: 0, slowest: 0 };
const modes = {};
const recalls = [];

async function fetchFile(entry) {
  const target = join(cacheDir, entry.id);
  if (existsSync(target) && sha256(readFileSync(target)) === entry.sha256) return new Uint8Array(readFileSync(target));
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const response = await fetch(entry.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (sha256(bytes) !== entry.sha256) throw new Error('sha256 differs from the pinned value');
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(target, bytes);
      return bytes;
    } catch (error) {
      last = error;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw new Error(`${entry.id}: ${last.message}`);
}

function streamsOf(cfb) {
  const get = (name) => {
    if (!cfb.ok) return null;
    const entry = cfb.find(name) || cfb.orphans.find((o) => o.name.toUpperCase() === name.toUpperCase());
    return entry && entry.type !== 'storage' ? cfb.read(entry) : null;
  };
  return { word: get('WordDocument'), '0Table': get('0Table'), '1Table': get('1Table') };
}

function timed(where, run) {
  const t0 = performance.now();
  const value = run();
  const ms = performance.now() - t0;
  if (ms > counts.slowest) counts.slowest = Math.round(ms);
  if (ms > 8000) fail(where, `took ${Math.round(ms)} ms`);
  return value;
}

function shapeProblem(result) {
  if (!STATUSES.has(result.status)) return `status ${result.status}`;
  if (!MODES.has(result.stats.mode)) return `mode ${result.stats.mode}`;
  if (!Array.isArray(result.paragraphs) || !Array.isArray(result.findings)) return 'result shape';
  for (const f of result.findings) if (!DOC_CODES.includes(f.code)) return `unknown code ${f.code}`;
  for (const p of result.paragraphs) {
    if (typeof p !== 'string') return 'paragraph is not a string';
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/.test(p)) return 'control character in a paragraph';
  }
  if ((result.status === 'ok') !== (result.paragraphs.some((p) => p.trim() !== ''))) return 'status does not match the text';
  return null;
}

const unmarked = (text) => text.replace(/\[(?:\d+|[ivxlcdm]+)\]/g, '');

function charSubsequence(small, large) {
  let at = 0;
  for (let i = 0; i < small.length; i++) {
    at = large.indexOf(small[i], at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

function foreignToken(damaged, ...oracles) {
  const lists = oracles.map((paragraphs) => ({ tokens: unmarked(paragraphs.join('\n')).split(/\s+/).filter(Boolean), from: 0 }));
  for (const paragraph of damaged) {
    for (const token of unmarked(paragraph).split(/\s+/)) {
      if (!token) continue;
      const found = lists.some((list) => {
        let at = list.from;
        while (at < list.tokens.length && !charSubsequence(token, list.tokens[at])) at++;
        if (at === list.tokens.length) return false;
        list.from = at;
        return true;
      });
      if (!found) return token;
    }
  }
  return null;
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

function damage(name, streams, whole, everything, visible, kind, seed, target) {
  const next = random(seed);
  const stream = streams[target];
  if (!stream || !stream.bytes || stream.bytes.length === 0) return;
  let bytes = stream.bytes;
  let holes = stream.holes || [];
  if (kind === 'cut') bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
  else {
    const from = Math.floor(next() * bytes.length);
    const to = Math.min(bytes.length, from + 1 + Math.floor(next() * (next() < 0.5 ? 64 : 6000)));
    bytes = bytes.slice();
    bytes.fill(0, from, to);
    holes = [...holes, [from, to]];
  }
  const where = `${name} ${target} ${kind} ${seed}`;
  const result = timed(where, () => readDoc({ ...streams, [target]: { bytes, holes } }));
  const problem = shapeProblem(result);
  if (problem) fail(where, problem);
  counts[kind === 'cut' ? 'truncations' : 'holes']++;
  if (target !== 'word' || whole.status !== 'ok' || result.status !== 'ok') return;
  if (result.stats.mode === 'fixed' || result.stats.mode === 'scan' || result.stats.mode === 'table') {
    if (!result.findings.some((f) => f.code === 'DOC_TEXT_SCANNED')) fail(where, 'a scanned read carries no DOC_TEXT_SCANNED finding');
    return;
  }
  if (whole.stats.mode !== result.stats.mode) return;
  if (result.findings.some((f) => f.code === 'DOC_CODEPAGE_GUESSED')) {
    counts.declared++;
    return;
  }
  const alien = foreignToken(result.paragraphs, whole.paragraphs, everything.paragraphs, visible.paragraphs);
  if (alien !== null) {
    counts.invented++;
    fail(where, `the damaged read holds "${alien.slice(0, 40)}", which the undamaged read does not`);
  }
}

async function pipeline(name, bytes, result) {
  const copy = bytes.slice();
  const piped = await runPipeline({ name, size: copy.length, buffer: copy.buffer }, env);
  const wanted = result.status === 'ok' ? 'salvaged' : result.status === 'encrypted' ? 'notSupported' : 'failed';
  if (piped.outcome !== wanted) fail(name, `the pipeline says ${piped.outcome}, the reader says ${result.status}`);
  counts[piped.outcome] = (counts[piped.outcome] || 0) + 1;
  if (piped.outcome !== 'salvaged') {
    if (piped.output) fail(name, 'an output was offered without text');
    return;
  }
  if (!/ \(salvaged text\)\.docx$/.test(piped.output.name)) fail(name, `output named ${piped.output.name}`);
  if (!piped.findings.some((f) => f.code === 'SALVAGE_TEXT_ONLY')) fail(name, 'no SALVAGE_TEXT_ONLY finding');
  const parts = unzipSync(piped.output.bytes);
  for (const [part, data] of Object.entries(parts)) if (/\.(xml|rels)$/.test(part) && !wellFormed(strFromU8(data))) fail(name, `${part} is not well formed`);
  const tokens = docxTokens(piped.output.bytes);
  const wantedTokens = result.paragraphs.join('\n').split(/\s+/).filter(Boolean);
  if (tokens.length !== wantedTokens.length || tokens.some((t, i) => t !== wantedTokens[i])) fail(name, 'the .docx text differs from what the reader returned');
  counts.packages++;
  return tokens;
}

function referenceTokens(entry) {
  if (!refDir) return null;
  const file = join(refDir, `${entry.id.replace(/\.[^.]+$/, '')}.txt`);
  return existsSync(file) ? readFileSync(file, 'utf8').split(/\s+/).filter(Boolean) : null;
}

async function check(entry, expect) {
  const bytes = await fetchFile(entry);
  counts.files++;
  const cfb = readCfb(bytes);
  const streams = streamsOf(cfb);
  if (!streams.word) {
    counts.notWord++;
    return;
  }
  const result = timed(entry.id, () => readDoc(streams));
  const key = `${result.status}/${result.stats.mode}`;
  modes[key] = (modes[key] || 0) + 1;
  const problem = shapeProblem(result);
  if (problem) fail(entry.id, problem);
  const dump = sha256(result.paragraphs.join('\n'));
  if (expect) {
    if (result.status !== expect.status) fail(entry.id, `status ${result.status}, pinned ${expect.status}`);
    if (result.stats.mode !== expect.mode) fail(entry.id, `mode ${result.stats.mode}, pinned ${expect.mode}`);
    if (result.stats.chars !== expect.chars) fail(entry.id, `${result.stats.chars} characters, pinned ${expect.chars}`);
    if (result.paragraphs.length !== expect.paragraphs) fail(entry.id, `${result.paragraphs.length} paragraphs, pinned ${expect.paragraphs}`);
    if (dump !== expect.dump) fail(entry.id, 'text differs from the pinned value');
  }
  const tokens = await pipeline(entry.id, bytes, result);
  const ref = referenceTokens(entry);
  if (ref && ref.length > 0 && tokens) {
    const value = recall(ref, tokens);
    recalls.push({ id: entry.id, value });
    if (expect && expect.recall !== null && expect.recall !== undefined && value < expect.recall - 0.002) fail(entry.id, `recall ${value.toFixed(3)} against the LibreOffice text export, pinned ${expect.recall}`);
  }
  if (result.status === 'ok' && (result.stats.mode === 'pieces' || result.stats.mode === 'word6') && bytes.length < 3_000_000) {
    const everything = readDoc(streams, { everything: true });
    const visible = readDoc(streams, { everything: true, codes: false });
    const id = parseInt(entry.sha256.slice(0, 6), 16);
    for (let i = 0; i < trials; i++) damage(entry.id, streams, result, everything, visible, 'cut', id + i, 'word');
    for (let i = 0; i < trials; i++) damage(entry.id, streams, result, everything, visible, 'hole', id + 100000 + i, 'word');
    for (const target of ['0Table', '1Table']) {
      for (let i = 0; i < Math.min(trials, 4); i++) damage(entry.id, streams, result, everything, visible, 'cut', id + 200000 + i, target);
      for (let i = 0; i < Math.min(trials, 4); i++) damage(entry.id, streams, result, everything, visible, 'hole', id + 300000 + i, target);
    }
  }
}

async function printPins(ids) {
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry) {
      console.error(`${id}: not in corpus/reach/cfb.json`);
      continue;
    }
    const bytes = await fetchFile(entry);
    const result = readDoc(streamsOf(readCfb(bytes)));
    const ref = referenceTokens(entry);
    const tokens = result.paragraphs.join('\n').split(/\s+/).filter(Boolean);
    const value = ref && ref.length > 0 ? Math.floor(recall(ref, tokens) * 1000) / 1000 : null;
    console.log(`  ['${id}', ${JSON.stringify({ status: result.status, mode: result.stats.mode, chars: result.stats.chars, paragraphs: result.paragraphs.length, dump: sha256(result.paragraphs.join('\n')), recall: value })}],`);
  }
}

if (printArg) {
  await printPins(printArg.slice(8).split(',').filter(Boolean));
  process.exit(0);
}

const work = everything ? entries.map((e) => [e.id, null]) : PINNED;
for (const [id, expect] of work) {
  const entry = byId.get(id);
  if (!entry) {
    fail(id, 'not in corpus/reach/cfb.json');
    continue;
  }
  try {
    await check(entry, expect);
  } catch (error) {
    fail(id, `threw ${error.stack ? error.stack.split('\n').slice(0, 3).join(' | ') : error}`);
  }
}

console.log(`files ${counts.files}: ${counts.salvaged} salvaged, ${counts.failed} failed, ${counts.notSupported} not supported; ${counts.packages} packages checked; ${counts.notWord} without a WordDocument stream`);
console.log(`damage: ${counts.truncations} truncations, ${counts.holes} holes, ${counts.invented} reads with text the undamaged read does not hold, ${counts.declared} reads that declare a guessed code page and are not compared; slowest read ${counts.slowest} ms`);
console.log(`reads: ${JSON.stringify(modes)}`);
if (recalls.length) {
  const sorted = recalls.map((r) => r.value).sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  console.log(`recall against the LibreOffice text export over ${sorted.length} files: median ${q(0.5).toFixed(3)}, p10 ${q(0.1).toFixed(3)}, mean ${mean.toFixed(3)}, at least 0.99 in ${sorted.filter((v) => v >= 0.99).length}`);
}
if (failures.length) {
  console.log(`${failures.length} failures:`);
  for (const line of failures.slice(0, everything ? 2000 : 40)) console.log(`  ${line}`);
  process.exit(1);
}
console.log('doc check: all good');
