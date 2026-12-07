import { test, assert, eq, env } from './harness.js';
import { xlsxEntries, pack } from './fixtures.js';
import { runPipeline } from '../js/core/pipeline.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';

const LIMIT = 3000;

function bigSheet(entries) {
  let rows = '';
  for (let r = 50; r < 400; r++) rows += `<row r="${r}"><c r="A${r}"><v>${r}</v></c></row>`;
  return entries.map(([name, content]) => (name === 'xl/worksheets/sheet1.xml' ? [name, content.replace('</sheetData>', `${rows}</sheetData>`)] : [name, content]));
}

async function run(bytes, limit) {
  const copyOf = bytes.slice();
  return runPipeline({ name: 'sample.xlsx', size: copyOf.length, buffer: copyOf.buffer }, limit ? { ...env, xmlPartLimit: limit } : env);
}

function files(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return unzipSync(out);
}

test('large part: a part past the limit is kept as it is and noted', async () => {
  const entries = bigSheet(xlsxEntries());
  const sheet = entries.find(([name]) => name === 'xl/worksheets/sheet1.xml')[1];
  assert(sheet.length > LIMIT, 'fixture is past the limit');
  for (const [name, content] of entries) if (name !== 'xl/worksheets/sheet1.xml') assert(content.length < LIMIT, `${name} is under the limit`);
  const result = await run(pack(entries), LIMIT);
  eq(result.outcome, 'noProblems');
  const noted = result.findings.find((f) => f.code === 'XML_TOO_LARGE_UNCHECKED');
  assert(noted && noted.part === 'xl/worksheets/sheet1.xml', 'noted on the part');
  assert(!result.findings.some((f) => f.code === 'XLSX_SHEET_REMOVED' || f.code === 'XML_UNRECOVERABLE'), 'nothing removed');
});

test('large part: a repair elsewhere keeps the large part byte for byte', async () => {
  const entries = bigSheet(xlsxEntries()).map(([name, content]) => (name === 'docProps/core.xml' ? [name, content.replace(/encoding="[^"]*"/, 'encoding="WTF-8"')] : [name, content]));
  const sheet = entries.find(([name]) => name === 'xl/worksheets/sheet1.xml')[1];
  const result = await run(pack(entries), LIMIT);
  eq(result.outcome, 'repaired');
  const out = files(result);
  eq(strFromU8(out['xl/worksheets/sheet1.xml']), sheet);
  assert(out['xl/workbook.xml'], 'workbook kept');
  assert(strFromU8(out['xl/workbook.xml']).includes('name="Data"'), 'sheet still listed');
  assert(!result.findings.some((f) => f.code === 'XLSX_SHEET_REMOVED'), 'sheet not removed');
  assert(result.tier < 2, 'an unchecked part is not tier 2');
});

test('large part: the same sheet under the limit is checked as before', async () => {
  const result = await run(pack(bigSheet(xlsxEntries())));
  eq(result.outcome, 'noProblems');
  assert(!result.findings.some((f) => f.code === 'XML_TOO_LARGE_UNCHECKED'), 'no note');
});
