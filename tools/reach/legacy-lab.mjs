import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../../js/core/pipeline.js';
import { readCfb } from '../../js/core/cfb/read.js';
import { recall } from '../text-extract.mjs';
import { docxTokens, xlsxTokens, pptxTokens, biffInfo, words } from './legacy-text.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cacheDir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const work = join(root, 'results', 'work', 'reach', 'legacy');
const casesPath = join(root, 'results', 'work', 'reach', 'cases.json');
const args = process.argv.slice(2);
const flag = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const refDoc = flag('ref-doc');
const refXls = flag('ref-xls');
const refPpt = flag('ref-ppt');
const loFile = flag('lo');
const oxmlFile = flag('oxml');
const only = flag('only');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => ['doc', 'dot', 'xls', 'ppt'].includes(e.ext) && (!only || e.id.includes(only)));

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
}

const env = { isWellFormed: async (text) => wellFormed(text), progress: () => {} };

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

function workbookBytes(bytes) {
  const cfb = readCfb(bytes);
  const entry = cfb.ok ? cfb.find('Workbook') || cfb.find('Book') : null;
  return entry ? cfb.read(entry).bytes : new Uint8Array(0);
}

function readJsonLines(path) {
  const map = new Map();
  if (!path || !existsSync(path)) return map;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    map.set(row.id, row);
  }
  return map;
}

function referenceFor(dir, entry, ext) {
  if (!dir) return null;
  const file = join(dir, `${entry.id.replace(/\.[^.]+$/, '')}.${ext}`);
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
}

const outputs = join(work, 'outputs');
rmSync(outputs, { recursive: true, force: true });
mkdirSync(outputs, { recursive: true });

const lo = readJsonLines(loFile);
const oxml = oxmlFile && existsSync(oxmlFile) ? JSON.parse(readFileSync(oxmlFile, 'utf8')) : null;
const rows = [];
const detail = [];
for (const entry of entries) {
  const bytes = await fetchFile(entry);
  const copy = bytes.slice();
  const result = await runPipeline({ name: entry.id, size: copy.length, buffer: copy.buffer }, env);
  const base = entry.id.replace(/\.[^.]+$/, '');
  const outExt = result.output ? result.output.name.split('.').pop() : null;
  const kind = outExt ? { docx: 'doc', xlsx: 'xls', pptx: 'ppt' }[outExt] : entry.ext === 'dot' ? 'doc' : entry.ext;
  let judgeLo = null;
  let judgeOxml = null;
  let value = null;
  let formulas = null;
  let date1904 = false;
  if (result.output) {
    const ext = outExt;
    writeFileSync(join(outputs, `${base}.${ext}`), result.output.bytes);
    if (lo.has(base)) judgeLo = { load: lo.get(base).load === true };
    if (oxml && oxml[base]) judgeOxml = { opens: oxml[base].opens, errors: oxml[base].errors, sample: oxml[base].sample || [] };
    const ours = ext === 'xlsx' ? xlsxTokens(result.output.bytes) : ext === 'pptx' ? pptxTokens(result.output.bytes) : docxTokens(result.output.bytes);
    const refBytes = ext === 'xlsx' ? referenceFor(refXls, entry, 'xlsx') : ext === 'pptx' ? referenceFor(refPpt, entry, 'pptx') : null;
    const refText = ext === 'docx' && refDoc && existsSync(join(refDoc, `${base}.txt`)) ? words(readFileSync(join(refDoc, `${base}.txt`), 'utf8')) : null;
    const ref = refBytes ? (ext === 'xlsx' ? xlsxTokens(refBytes) : pptxTokens(refBytes)) : refText;
    if (ref && ref.length) value = recall(ref, ours);
    if (ext === 'xlsx') ({ formulas, date1904 } = biffInfo(workbookBytes(bytes)));
  }
  const damage = result.findings.filter((f) => !['SALVAGE_TEXT_ONLY', 'XLS_SHEET_NAME_FIXED', 'XLS_DATES_UNSURE'].includes(f.code)).length;
  rows.push({
    id: `reach-legacy/${base}`,
    kind,
    healthy: false,
    label: result.outcome === 'salvaged' ? 'salvaged' : 'unrecoverable',
    findings: result.findings.map((f) => f.code),
    judges: { lo: judgeLo, oxml: judgeOxml },
    recall: value
  });
  detail.push({ id: entry.id, kind, outcome: result.outcome, recall: value, formulas, date1904, damage });
}

writeFileSync(join(work, 'rows.json'), JSON.stringify(rows));
writeFileSync(join(work, 'detail.json'), JSON.stringify(detail));

const previous = existsSync(casesPath) ? JSON.parse(readFileSync(casesPath, 'utf8')) : [];
const merged = previous.filter((row) => !String(row.id).startsWith('reach-legacy/')).concat(rows);
mkdirSync(dirname(casesPath), { recursive: true });
writeFileSync(casesPath, JSON.stringify(merged));

const q = (v, p) => v.slice().sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))];
function summary(name, set) {
  const v = set.filter((d) => d.recall !== null).map((d) => d.recall);
  if (!v.length) return console.log(`${name}: no recall measured`);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  console.log(`${name}: ${v.length} files, median ${q(v, 0.5).toFixed(3)}, p10 ${q(v, 0.1).toFixed(3)}, mean ${mean.toFixed(3)}, at least 0.99 in ${v.filter((x) => x >= 0.99).length}, under 0.9 in ${v.filter((x) => x < 0.9).length}`);
}
for (const kind of ['doc', 'xls', 'ppt']) {
  const set = detail.filter((d) => d.kind === kind);
  const outcomes = {};
  for (const d of set) outcomes[d.outcome] = (outcomes[d.outcome] || 0) + 1;
  console.log(`${kind}: ${set.length} files ${JSON.stringify(outcomes)}`);
}
summary('doc, all', detail.filter((d) => d.kind === 'doc'));
summary('xls, all', detail.filter((d) => d.kind === 'xls'));
summary('ppt, all', detail.filter((d) => d.kind === 'ppt'));
summary('xls, no formulas, no 1904 date system, no damage findings', detail.filter((d) => d.kind === 'xls' && d.formulas === 0 && !d.date1904 && d.damage === 0));
summary('xls, with formulas, no damage findings', detail.filter((d) => d.kind === 'xls' && d.formulas > 0 && d.damage === 0));
summary('xls, damage findings', detail.filter((d) => d.kind === 'xls' && d.damage > 0));
const judged = rows.filter((r) => r.label === 'salvaged');
const rejectedLo = judged.filter((r) => r.judges.lo && !r.judges.lo.load).length;
const rejectedOxml = judged.filter((r) => r.judges.oxml && (!r.judges.oxml.opens || r.judges.oxml.errors > 0)).length;
console.log(`salvaged outputs: ${judged.length}; judged by LibreOffice ${judged.filter((r) => r.judges.lo).length}, rejected ${rejectedLo}; judged by Open XML SDK ${judged.filter((r) => r.judges.oxml).length}, rejected ${rejectedOxml}`);
console.log(`wrote ${rows.length} rows to ${casesPath} and the outputs to ${outputs}`);
