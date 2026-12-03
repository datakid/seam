import { readXls } from './xls.js';
import { buildXlsx } from '../salvage.js';
import { verifyPackage } from '../verify.js';
import { TIER_STRUCTURAL } from '../tiers.js';
import { OUTPUT_MIME } from '../constants.js';
import { baseName, detectedLabel, finding, notSupportedResult, sentenceFor } from '../report.js';
import { CHIPS } from '../identify.js';
import { copy } from '../../copy.js';

const WORKBOOK = /^(workbook|book)$/i;

function streamOf(cfb) {
  const entry = cfb.ok ? cfb.find('Workbook') || cfb.find('Book') : null;
  const orphan = cfb.orphans.find((o) => WORKBOOK.test(o.name));
  const chosen = entry || orphan;
  return chosen ? cfb.read(chosen) : null;
}

function detectedFor(identity) {
  return { kind: identity.kind, chip: CHIPS[identity.kind], label: detectedLabel(identity, null) };
}

function outcome(kind, identity, findings, extra = {}) {
  return {
    outcome: kind,
    detected: detectedFor(identity),
    findings,
    sentence: extra.sentence || sentenceFor(kind, findings, extra.reason),
    output: extra.output || null,
    extraOutput: null,
    preview: extra.preview || null,
    verified: Boolean(extra.output),
    ...(extra.output ? { tier: TIER_STRUCTURAL } : {})
  };
}

function previewOf(sheets) {
  const lines = [];
  for (const sheet of sheets) {
    lines.push(sheet.name);
    for (const row of sheet.rows) lines.push(row.cells.map((c) => c.value).join('\t'));
  }
  return lines.join('\n').slice(0, 600);
}

function findingsOf(read) {
  const nameOf = (index) => {
    const sheet = read.sheets.find((s) => s.index === index);
    return sheet ? sheet.name : undefined;
  };
  return read.findings.map((f) => finding(f.code, null, f.sheet === undefined ? {} : { name: f.name || nameOf(f.sheet) }));
}

export async function xlsResult(identity, cfb, input, env) {
  const stream = streamOf(cfb);
  if (!stream) return notSupportedResult(identity);
  const read = readXls(stream.bytes, { holes: stream.holes });
  if (read.findings.some((f) => f.code === 'XLS_ENCRYPTED')) return outcome('notSupported', identity, [], { sentence: copy.legacyXls.encrypted });
  const findings = findingsOf(read);
  const cells = read.sheets.reduce((n, sheet) => n + sheet.rows.reduce((m, row) => m + row.cells.length, 0), 0);
  if (cells === 0) {
    const untouched = read.sheets.length > 0 && read.findings.every((f) => ['XLS_SHEET_NAME_FIXED', 'XLS_DATES_UNSURE'].includes(f.code));
    return outcome('failed', identity, findings, { reason: untouched ? copy.legacyXls.empty : copy.reasons.nothing });
  }
  const bytes = buildXlsx(read.sheets);
  const verdict = await verifyPackage(bytes, env, { key: 'xlsx', ext: 'xlsx' });
  if (!verdict.ok) return outcome('failed', identity, findings, { reason: copy.reasons.verify });
  findings.push(finding('SALVAGE_TEXT_ONLY'));
  return outcome('salvaged', identity, findings, {
    sentence: copy.legacyXls.salvaged,
    output: { bytes, name: `${baseName(input.name)} (salvaged).xlsx`, mime: OUTPUT_MIME.xlsx },
    preview: previewOf(read.sheets)
  });
}
