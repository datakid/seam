import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8, strToU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { xlsxEntries, pack } from './fixtures.js';

async function run(entries) {
  const bytes = pack(entries);
  return runPipeline({ name: 'Book.xlsx', size: bytes.length, buffer: bytes.buffer }, nodeEnv);
}

function edit(entries, name, change) {
  return entries.map(([entry, data]) => (entry === name ? [entry, strToU8(change(typeof data === 'string' ? data : strFromU8(data)))] : [entry, data]));
}

function sheetOf(result) {
  return strFromU8(unzipSync(result.output.bytes)['xl/worksheets/sheet1.xml']);
}

const count = (result, code) => result.findings.filter((f) => f.code === code).reduce((sum, f) => sum + f.data.n, 0);

test('a cell address with stray characters after it is cut back to the address', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="A2">', '<c r="A2 s=">').replace('<c r="C2">', '<c r="C2g">')));
  const sheet = sheetOf(result);
  assert.ok(sheet.includes('<c r="A2">') && sheet.includes('<c r="C2">'));
  assert.equal(count(result, 'XLSX_CELL_REF_FITTED'), 2);
  assert.equal(count(result, 'XLSX_CELL_REF_DROPPED'), 0);
  assert.equal(result.outcome, 'repaired');
});

test('a lower case column letter in an address is restored', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="B3">', '<c r="b3">')));
  assert.ok(sheetOf(result).includes('<c r="B3">'));
  assert.equal(count(result, 'XLSX_CELL_REF_FITTED'), 1);
});

test('an address that holds no cell reference is dropped and the loss is reported', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="A2">', '<c r="Blse">').replace('<c r="B2">', '<c r="">')));
  const sheet = sheetOf(result);
  assert.ok(!sheet.includes('Blse') && !sheet.includes('r=""'));
  assert.equal(count(result, 'XLSX_CELL_REF_DROPPED'), 2);
  assert.equal(result.outcome, 'partial');
});

test('a cut back address that would land on another row or column is dropped instead', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="A2">', '<c r="A9x">').replace('<c r="C2">', '<c r="A2x">')));
  const sheet = sheetOf(result);
  assert.ok(!sheet.includes('A9x') && !sheet.includes('A2x'));
  assert.equal(count(result, 'XLSX_CELL_REF_FITTED'), 0);
  assert.equal(count(result, 'XLSX_CELL_REF_DROPPED'), 2);
});

test('a row number with stray characters is cut back and an unreadable one is dropped', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<row r="2">', '<row r="2x">').replace('<row r="3">', '<row r="x">')));
  const sheet = sheetOf(result);
  assert.ok(sheet.includes('<row r="2">'));
  assert.ok(!sheet.includes('r="x"') && !sheet.includes('r="2x"'));
  assert.equal(count(result, 'XLSX_CELL_REF_FITTED'), 1);
  assert.equal(count(result, 'XLSX_CELL_REF_DROPPED'), 1);
});

test('addresses that are already valid are left alone', async () => {
  const result = await run(xlsxEntries());
  assert.equal(count(result, 'XLSX_CELL_REF_FITTED') + count(result, 'XLSX_CELL_REF_DROPPED'), 0);
  assert.equal(result.outcome, 'noProblems');
});

const unclosed = (t) => t.replace('</worksheet>', '');

test('a number cell that holds text is cleared and the loss is reported', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => unclosed(t.replace(/<c r="A2"><v>\d+<\/v>/, '<c r="A2"><v>12x</v>'))));
  const sheet = sheetOf(result);
  assert.ok(!sheet.includes('12x'));
  assert.match(sheet, /<c r="A2"\/>|<c r="A2"><\/c>/);
  assert.equal(count(result, 'XLSX_VALUE_CLEARED'), 1);
  assert.equal(result.outcome, 'partial');
});

test('a number cell whose value holds another element is cleared', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => unclosed(t.replace(/<c r="B2"><v>\d+<\/v>/, '<c r="B2"><v> r="75"><v>0</v></v>'))));
  const sheet = sheetOf(result);
  assert.ok(!sheet.includes('r="75"'));
  assert.equal(count(result, 'XLSX_VALUE_CLEARED'), 1);
});

test('numbers in plain, signed and exponent form are kept', async () => {
  const result = await run(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => unclosed(t.replace(/<c r="A2"><v>\d+<\/v>/, '<c r="A2"><v>-1.5E+3</v>').replace(/<c r="B2"><v>\d+<\/v>/, '<c r="B2"><v>.25</v>'))));
  const sheet = sheetOf(result);
  assert.ok(sheet.includes('<v>-1.5E+3</v>') && sheet.includes('<v>.25</v>'));
  assert.equal(count(result, 'XLSX_VALUE_CLEARED'), 0);
});
