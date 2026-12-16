import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8, strToU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { xlsxEntries, docxEntries, pack } from './fixtures.js';

const CORE = (dates) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Fixture</dc:title>${dates}</cp:coreProperties>`;
const date = (tag, value) => `<dcterms:${tag} xsi:type="dcterms:W3CDTF">${value}</dcterms:${tag}>`;

async function run(entries, name) {
  const bytes = pack(entries.map(([entry, data]) => (entry === 'docProps/core.xml' ? [entry, strToU8(CORE(name.dates))] : [entry, data])));
  return runPipeline({ name: name.file, size: bytes.length, buffer: bytes.buffer }, nodeEnv);
}

const coreOf = (result) => strFromU8(unzipSync(result.output.bytes)['docProps/core.xml']);
const count = (result, code) => result.findings.filter((f) => f.code === code).reduce((sum, f) => sum + f.data.n, 0);

test('a creation date with stray characters in place of the time is removed', async () => {
  const result = await run(xlsxEntries(), { file: 'Book.xlsx', dates: date('created', '2026-01-06Teeee') + date('modified', '2026-03-09T12:20:57Z') });
  const core = coreOf(result);
  assert.ok(!core.includes('created'));
  assert.ok(core.includes('2026-03-09T12:20:57Z'));
  assert.equal(count(result, 'CORE_DATE_REMOVED'), 1);
});

test('a date whose time is complete but followed by stray characters is cut back', async () => {
  const result = await run(docxEntries(), { file: 'Doc.docx', dates: date('modified', '2007-08-15T06:50:14Zxx') });
  assert.ok(coreOf(result).includes('>2007-08-15T06:50:14Z<'));
  assert.equal(count(result, 'CORE_DATE_FITTED'), 1);
});

test('a date with an impossible month is removed', async () => {
  const result = await run(xlsxEntries(), { file: 'Book.xlsx', dates: date('created', '2026-13-06T10:00:00Z') });
  assert.ok(!coreOf(result).includes('created'));
});

test('valid dates are left alone, including a time without a zone', async () => {
  const result = await run(xlsxEntries(), { file: 'Book.xlsx', dates: date('created', '2026-01-06T13:11:10Z') + date('modified', '2026-03-09T12:20:57.5+02:00') + date('lastPrinted', '2016-03-24T06:25:45.000') });
  assert.equal(count(result, 'CORE_DATE_FITTED') + count(result, 'CORE_DATE_REMOVED'), 0);
});
