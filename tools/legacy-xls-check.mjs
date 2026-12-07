import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { readCfb } from '../js/core/cfb/read.js';
import { readXls, XLS_CODES } from '../js/core/legacy/xls.js';
import { buildXlsx } from '../js/core/salvage.js';
import { fetchRetry } from './fetch-retry.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'xls');
const SHA = '52401ba0d834014c098a60873f24022ee401df3f';
const BASE = `https://raw.githubusercontent.com/apache/poi/${SHA}/`;
const everything = process.argv.includes('--all');
const trialsArg = process.argv.find((a) => a.startsWith('--trials='));
const trials = trialsArg ? Math.max(1, Number(trialsArg.slice(9)) || 12) : 12;

const FILES = [
  ['test-data/spreadsheet/57798.xls', 'bb331c20bbba05ac5fda08211fca6c4f9c5ec2b6304050f5695cd7b339c830ce', { sheets: 3, cells: 4, dump: '2399dc76aa047516f92536fd62e3957b647713566c787287d3802dc8d9cf1001', encrypted: false }],
  ['test-data/spreadsheet/1904DateWindowing.xls', 'b83c02ab96f07c1ae86a1fbf7df6c24101db5e11fd27a9efbc9711a9b77ca079', { sheets: 3, cells: 2, dump: '56adbdee70d684fd9146d30c678cdf9ed6a8703297e1fb3004a2ceaeac41f836', encrypted: false }],
  ['test-data/spreadsheet/WrongFormulaRecordType.xls', '3e6fb4bc9d5133a98645b6c728a0148ffc75fbd3a321329954bc2b5ecce9415a', { sheets: 1, cells: 12, dump: '4d0ef1646351886ad4d9879bbc1ba5bc06f944fae125750e7b51cdc128569670', encrypted: false }],
  ['test-data/spreadsheet/59074.xls', 'f03a5719317b9de6ca133fd9194b86c0b2846694d042caa5b5272327bd04d67b', { sheets: 1, cells: 245, dump: 'e89f3ec972bc86bd9d3f74d9300f2b462a776a3d898c040d7c44930b82222f05', encrypted: false }],
  ['test-data/spreadsheet/BOOK_in_capitals.xls', '26f541119e88b4f97433b5c1581ba67ccd7d55f3ece1361c8ec14b8a62b6ea17', { sheets: 1, cells: 56, dump: 'beb397e0e329a9b90e9be711c70e490043c4e55ebe890ff1b06597e724c95a3f', encrypted: false }],
  ['test-data/spreadsheet/WORKBOOK_in_capitals.xls', '1bfdb1a50e01b0552687ffa99be56d5947819c22f4dd0695c8e581f6b21a5c8e', { sheets: 1, cells: 1947, dump: '7d7c07c33225dfb6138bd1c698de633e80d1998b09501ac9bebefb9d6f15c182', encrypted: false }],
  ['test-data/spreadsheet/StringContinueRecords.xls', '17a24ffbd0ee3124216885cd869a61140245cf8474bbec6a3f15f49179836225', { sheets: 3, cells: 10007, dump: 'bbc2f583457cd593807cdb6664a591df0aa0784619525ec410ba9626c095e766', encrypted: false }],
  ['test-data/spreadsheet/styles-3563.xls', '426a7d74dc0a144493a5894e9c01d7508a5d205b555e14d7407f3a3cc11d6ac6', { sheets: 1, cells: 2267, dump: '632a768a8dd107cf73c14e23619598877c8fd6fef6a0ae12ead529d389630ff4', encrypted: false }],
  ['test-data/spreadsheet/47245_test.xls', 'ae3e9f9e379c662097e8b49973fd8366eb171bd6aa2b8bcf5a8595665411174f', { sheets: 4, cells: 10330, dump: '07adcb36f95c66116c3c94918738a86c51a82b160905f5cea1764bb88927e883', encrypted: false }],
  ['test-data/spreadsheet/15228.xls', 'ceb03c0228ad73cc382ea3d4e98223fcb6406887936f0e89b9acd2c8eb87d8fe', { sheets: 18, cells: 14874, dump: 'a7a21557b8e7b11df877820988f2c9f097df8704d288639b94a20f5d4d3d0c92', encrypted: false }],
  ['test-data/spreadsheet/44891.xls', 'f97fcb68a00d712ae2234bf183165da98da1a51e74a5afc0b0365cfa8c31d992', { sheets: 3, cells: 3843, dump: 'c3bf8160ee6adf04b603ac259403d2383dcbe28c8d018535b470b916e1837d17', encrypted: false }],
  ['test-data/spreadsheet/shared_formulas.xls', 'cb2cbcd9c0cc4424622d36dd63596b963775c9921dfb196772f70622f2474ab1', { sheets: 1, cells: 81, dump: '106d378a1f43bafef4344a514e9e6a1661c6d0aa121a47c97d6a4a07ffd45e56', encrypted: false }],
  ['test-data/spreadsheet/testRVA.xls', '9af1ad2b8c4146a019b3eff2b1c48a5b0cde3f2cf413ba5a8463dcfbb93692c2', { sheets: 1, cells: 178, dump: 'c8a48a5d994ba28ccf167c973acee6b07d5d391acdd59dc008640405ba0ad153', encrypted: false }],
  ['test-data/spreadsheet/Basic_Expense_Template_2011.xls', '045d3dd646819787b84e6a078226fe6571b009210506958d31d2feb96404f387', { sheets: 4, cells: 2030, dump: '482c236fee7fb0278122ae9c5e701f47e538ccfb08ba1d79ec368ebe4af0b292', encrypted: false }],
  ['test-data/spreadsheet/FormatChoiceTests.xls', 'fe22201e53bcc5bb710a5d61264c6b9795ecc030e03d1cd38deb045c6204682b', { sheets: 2, cells: 138, dump: '789bbb16cf7c62ada47b19dc80c02470e46817199d1c7d18080a895da59138b3', encrypted: false }],
  ['test-data/spreadsheet/LookupFunctionsTestCaseData.xls', 'db71048f1034cf9b435469d7c8ab685501e62e5aa01bafe9209cd5717926f4ea', { sheets: 6, cells: 1538, dump: '313005f0858f0ad463f0744e8d76fbc024eccf1daac1c3979ca1b854afd1f404', encrypted: false }],
  ['test-data/spreadsheet/external_name.xls', '571ad20771957c4f6af4b24daf7e1001782d035822879f8cd3e756948073340b', { sheets: 4, cells: 2015, dump: 'b90be655a59e68f1735f4bcc15430fae923e91952ba98a178504b062cfdaba46', encrypted: false }],
  ['test-data/spreadsheet/39634.xls', '4dba64ab6e3747a5392dec65481bbc3ff37db92c4cd248ce6683ae37fb983bba', { sheets: 2, cells: 868, dump: 'cdbc9232a6b3740acd957120de42b09e167795400f272950ebf970f9dc4cb36b', encrypted: false }],
  ['test-data/spreadsheet/password.xls', '3ad12a829132d9c157d213c623af9c534b1449c42e93ab39b17ca53c909ac412', { sheets: 0, cells: 0, dump: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encrypted: true }],
  ['test-data/spreadsheet/xor-encryption-abc.xls', 'c61c8714ae9cb77251235606cbfc84e5d289c7ce6bef940da57dd2518f3c90fa', { sheets: 0, cells: 0, dump: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encrypted: true }],
  ['test-data/spreadsheet/35897-type4.xls', 'ec9a7eaf4969933fc8d71308e114e6504e40dcce4706fba1ea1a7be3131f325b', { sheets: 0, cells: 0, dump: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encrypted: true }],
  ['test-data/spreadsheet/41139.xls', '8cc6e056986a32375efff353cd3a422921f5664dc0c05b75743d98c22edd4c76', { sheets: 1, cells: 147, dump: '74ed831aa873a83fe2d26a52ca909725e54fef68828b4b0fb01038ed929f13a3', encrypted: false }],
  ['test-data/spreadsheet/45290.xls', '90720bb40a6c6931ac3b37338324d521fe7e48e8d36ef9664f9c01962bd61c5a', { sheets: 1, cells: 461, dump: 'ec9230e9842cfa352c50da29497099e024d7fd3b07820f8fee26d069b6f730ca', encrypted: false }],
  ['test-data/spreadsheet/47251_1.xls', '635e5b676dc3be6458d69611fdedefcbbb795c139e346c756f9e72fdbd3954dc', { sheets: 1, cells: 252, dump: '819d42c04247ee28ed21256c875a74f44d73e279ef8be6b5017c58606dce2c04', encrypted: false }],
  ['test-data/spreadsheet/57456.xls', 'e09bf01066e5ca7e7d3a6d613d458b0c6ff398ad77c9c74d603f18943e3792a7', { sheets: 1, cells: 0, dump: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encrypted: false }],
  ['test-data/spreadsheet/61300.xls', '69ed9206b5d117e4a830f2a0689bd7401a9dbf34116bbbfebc72af6197230b8c', { sheets: 0, cells: 0, dump: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encrypted: false }]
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
const counts = { files: 0, cells: 0, packages: 0, truncations: 0, holes: 0, zeroed: 0, invented: 0, slowest: 0 };

async function fetchFile(path, hash) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const target = join(cacheDir, name);
  if (existsSync(target) && sha256(readFileSync(target)) === hash) return new Uint8Array(readFileSync(target));
  const response = await fetchRetry(BASE + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== hash) throw new Error(`${path}: sha256 differs from the pinned value`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(target, bytes);
  return bytes;
}

function workbookOf(bytes) {
  const cfb = readCfb(bytes);
  const entry = cfb.ok ? cfb.find('Workbook') || cfb.find('Book') : null;
  return entry ? cfb.read(entry) : null;
}

function linesOf(result) {
  const lines = new Map();
  for (const sheet of result.sheets) for (const row of sheet.rows) for (const c of row.cells) lines.set(`${sheet.at}|${c.letters}${c.row}`, `${c.kind}|${c.value}`);
  return lines;
}

function shapeProblem(result) {
  if (!Array.isArray(result.sheets) || !Array.isArray(result.findings)) return 'result shape';
  for (const f of result.findings) if (!XLS_CODES.includes(f.code)) return `unknown code ${f.code}`;
  for (const sheet of result.sheets) {
    if (sheet.name.length === 0 || sheet.name.length > 31 || /[:\\\/?*\[\]]/.test(sheet.name)) return `sheet name ${JSON.stringify(sheet.name)}`;
    let last = 0;
    for (const row of sheet.rows) {
      if (row.row <= last || row.row > 65536) return 'row order';
      last = row.row;
    }
  }
  return null;
}

function timed(where, run) {
  const t0 = performance.now();
  const value = run();
  const ms = performance.now() - t0;
  if (ms > counts.slowest) counts.slowest = Math.round(ms);
  if (ms > 8000) fail(where, `took ${Math.round(ms)} ms`);
  return value;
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

function damaged(name, stream, whole, kind, seed) {
  const next = random(seed);
  let bytes = stream.bytes;
  let holes = stream.holes;
  if (kind === 'cut') bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
  else if (kind === 'zero') {
    if (bytes.length < 1200) return;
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
  const result = timed(`${name} ${kind} ${seed}`, () => readXls(bytes, { holes }));
  const problem = shapeProblem(result);
  if (problem) fail(`${name} ${kind} ${seed}`, problem);
  const lines = linesOf(result);
  const unsure = result.findings.some((f) => f.code === 'XLS_DATES_UNSURE');
  for (const [key, value] of lines) {
    const was = whole.get(key);
    if (unsure && was !== undefined && value.startsWith('n|') && was.startsWith('n|') && Math.abs(Number(value.slice(2)) - Number(was.slice(2))) === 1462) continue;
    if (was !== value) {
      counts.invented++;
      fail(`${name} ${kind} ${seed}`, `${key} = ${value} is not what the undamaged file holds (${was})`);
      break;
    }
  }
  counts[kind === 'cut' ? 'truncations' : kind === 'zero' ? 'zeroed' : 'holes']++;
}

async function check(path, hash, expect) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const bytes = await fetchFile(path, hash);
  counts.files++;
  const stream = workbookOf(bytes);
  if (!stream) {
    if (expect) fail(name, 'no workbook stream');
    return;
  }
  const result = timed(name, () => readXls(stream.bytes, { holes: stream.holes }));
  const problem = shapeProblem(result);
  if (problem) fail(name, problem);
  const lines = linesOf(result);
  counts.cells += lines.size;
  if (expect) {
    const dump = sha256(result.sheets.flatMap((sheet) => sheet.rows.flatMap((row) => row.cells.map((c) => `${sheet.index}|${sheet.name}|${c.letters}${c.row}|${c.kind}|${c.value}`))).join('\n'));
    const encrypted = result.findings.some((f) => f.code === 'XLS_ENCRYPTED');
    if (result.sheets.length !== expect.sheets) fail(name, `${result.sheets.length} sheets, pinned ${expect.sheets}`);
    if (lines.size !== expect.cells) fail(name, `${lines.size} cells, pinned ${expect.cells}`);
    if (dump !== expect.dump) fail(name, 'cell dump differs from the pinned value');
    if (encrypted !== expect.encrypted) fail(name, `encrypted ${encrypted}, pinned ${expect.encrypted}`);
  }
  if (result.sheets.length > 0) {
    const built = buildXlsx(result.sheets);
    const parts = unzipSync(built);
    let cellTags = 0;
    for (const [part, data] of Object.entries(parts)) {
      const text = strFromU8(data);
      if (part.endsWith('.xml') || part.endsWith('.rels')) if (!wellFormed(text)) fail(name, `${part} is not well formed`);
      if (part.startsWith('xl/worksheets/')) cellTags += (text.match(/<c r=/g) || []).length;
    }
    if (cellTags !== lines.size) fail(name, `the built workbook holds ${cellTags} cells, the reader found ${lines.size}`);
    const copy = built.slice();
    const piped = await runPipeline({ name: 'built.xlsx', size: copy.length, buffer: copy.buffer }, env);
    if (piped.outcome !== 'noProblems') fail(name, `the built workbook is ${piped.outcome}, not clean`);
    counts.packages++;
  }
  if (lines.size > 0 && stream.bytes.length < 3_000_000) {
    const id = parseInt(hash.slice(0, 6), 16);
    for (let i = 0; i < trials; i++) damaged(name, stream, lines, 'cut', id + i);
    for (let i = 0; i < trials; i++) damaged(name, stream, lines, 'hole', id + 100000 + i);
    for (let i = 0; i < trials; i++) damaged(name, stream, lines, 'zero', id + 200000 + i);
  }
}

for (const [path, hash, expect] of FILES) {
  try {
    await check(path, hash, expect);
  } catch (error) {
    fail(path, String(error && error.message ? error.message : error).slice(0, 200));
  }
}

if (everything && existsSync(cacheDir)) {
  const pinned = new Set(FILES.map(([path]) => path.slice(path.lastIndexOf('/') + 1)));
  for (const name of readdirSync(cacheDir).sort()) {
    if (pinned.has(name) || !name.endsWith('.xls')) continue;
    try {
      const bytes = new Uint8Array(readFileSync(join(cacheDir, name)));
      const stream = workbookOf(bytes);
      if (!stream) continue;
      counts.files++;
      const result = timed(name, () => readXls(stream.bytes, { holes: stream.holes }));
      const problem = shapeProblem(result);
      if (problem) fail(name, problem);
      const lines = linesOf(result);
      counts.cells += lines.size;
      if (lines.size > 0 && stream.bytes.length < 3_000_000) {
        const id = parseInt(sha256(bytes).slice(0, 6), 16);
        for (let i = 0; i < Math.max(6, trials >> 1); i++) damaged(name, stream, lines, 'cut', id + i);
        for (let i = 0; i < Math.max(6, trials >> 1); i++) damaged(name, stream, lines, 'hole', id + 100000 + i);
        for (let i = 0; i < Math.max(6, trials >> 1); i++) damaged(name, stream, lines, 'zero', id + 200000 + i);
      }
    } catch (error) {
      fail(name, String(error && error.message ? error.message : error).slice(0, 200));
    }
  }
}

console.log(JSON.stringify({ ...counts, failures: failures.length }));
if (failures.length > 0) {
  for (const line of failures.slice(0, 40)) console.log(line);
  process.exit(1);
}
