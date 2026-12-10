import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { parseTree, serializeTree } from '../js/core/xml-repair.js';
import { loadSchemaTable } from '../js/core/schema-check.js';
import { openedTable } from '../js/core/schema-fill.js';
import { SCHEMA_VALUES } from '../js/core/data/schema-values.js';
import { pruneTree } from '../js/core/schema-prune.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { docxEntries } from './fixtures.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const table = openedTable(await loadSchemaTable({}));

function prune(text) {
  const tree = parseTree(text);
  const result = pruneTree(table, SCHEMA_VALUES, tree);
  return { result, text: serializeTree(tree) };
}

test('an element the format does not allow is removed when it holds no text, and kept when it does', () => {
  const { result, text } = prune(`<w:styles xmlns:w="${W}"><w:docDefaults/><w:bogusEmpty/><w:style w:type="paragraph" w:styleId="A"><w:name w:val="A"/><w:bogusText>keep me</w:bogusText></w:style></w:styles>`);
  assert.ok(!text.includes('bogusEmpty'));
  assert.ok(text.includes('<w:bogusText>keep me</w:bogusText>'));
  assert.equal(result.removed, 1);
});

test('a required attribute that the damage removed is put back with a valid value', () => {
  const { result, text } = prune(`<w:document xmlns:w="${W}"><w:body><w:p><w:pPr><w:tabs><w:tab w:pos="720"/></w:tabs></w:pPr></w:p></w:body></w:document>`);
  assert.match(text, /<w:tab w:pos="720" w:val="[a-zA-Z]+"\/>/);
  assert.equal(result.filled, 1);
});

test('a required child that the damage removed is put back', () => {
  const { text } = prune(`<w:document xmlns:w="${W}"><w:body><w:p><w:pPr><w:tabs/></w:pPr></w:p></w:body></w:document>`);
  assert.match(text, /<w:tabs><w:tab /);
});

test('a tree with nothing wrong is not changed', () => {
  const source = `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>text</w:t></w:r></w:p></w:body></w:document>`;
  const { result, text } = prune(source);
  assert.equal(text, source);
  assert.deepEqual(result, { removed: 0, filled: 0 });
});

function storedZip(entries) {
  const files = {};
  for (const [name, content] of entries) files[name] = [strToU8(content), { level: 0, mtime: new Date(2026, 0, 2, 3, 4, 6) }];
  return zipSync(files);
}

function flipStored(zip, part, from, to) {
  assert.equal(from.length, to.length);
  const bytes = zip.slice();
  const view = new DataView(bytes.buffer);
  const wanted = strToU8(part);
  for (let at = 0; at + 30 < bytes.length; at++) {
    if (view.getUint32(at, true) !== 0x04034b50) continue;
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = bytes.subarray(at + 30, at + 30 + nameLength);
    if (name.length !== wanted.length || !name.every((byte, index) => byte === wanted[index])) continue;
    const start = at + 30 + nameLength + extraLength;
    const size = view.getUint32(at + 18, true);
    const text = strFromU8(bytes.subarray(start, start + size));
    const index = text.indexOf(from);
    assert.notEqual(index, -1, `${from} in ${part}`);
    bytes.set(strToU8(to), start + index);
    return bytes;
  }
  throw new Error(`no entry ${part}`);
}

async function run(bytes, env = nodeEnv) {
  const copy = bytes.slice();
  return runPipeline({ name: 'sample.docx', size: copy.length, buffer: copy.buffer }, env);
}

function partsOf(result) {
  const bytes = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
}

const codes = (result) => result.findings.map((entry) => entry.code);

function withStyles(styles) {
  return docxEntries().map(([name, content]) => (name === 'word/styles.xml' ? [name, content.replace('<w:docDefaults/>', styles)] : [name, content]));
}

test('a damaged part with an element that cannot stand loses that element, and a second read finds no problem', async () => {
  const entries = withStyles('<w:docDefaults/><w:bogusEmpty/>');
  const zip = flipStored(storedZip(entries), 'word/styles.xml', 'w:docDefaults', 'w:docDefaultz');
  const first = await run(zip);
  assert.ok(codes(first).includes('SCHEMA_PRUNED') || codes(first).includes('SCHEMA_NAMES_FIXED'), JSON.stringify(codes(first)));
  assert.ok(!partsOf(first)['word/styles.xml'].includes('bogusEmpty'));
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('a damaged part that still cannot be valid is rebuilt with the required content only, and the text of the document stays', async () => {
  const entries = withStyles('<w:docDefaults/><w:bogusText>text in a style part</w:bogusText>');
  const zip = flipStored(storedZip(entries), 'word/styles.xml', 'w:docDefaults', 'w:docDefaultz');
  const first = await run(zip);
  assert.ok(codes(first).includes('PART_REGENERATED'), JSON.stringify(codes(first)));
  const parts = partsOf(first);
  assert.ok(!parts['word/styles.xml'].includes('bogusText'));
  assert.ok(parts['word/document.xml'].includes('First paragraph of the fixture document.'));
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('the same element in a part whose data is intact is not touched', async () => {
  const result = await run(storedZip(withStyles('<w:docDefaults/><w:bogusEmpty/>')));
  assert.ok(!codes(result).some((code) => code.startsWith('SCHEMA_PRUNED') || code === 'PART_REGENERATED'), JSON.stringify(codes(result)));
});

test('turning the stage off through the environment leaves the damaged part as the earlier stages left it', async () => {
  const entries = withStyles('<w:docDefaults/><w:bogusEmpty/>');
  const zip = flipStored(storedZip(entries), 'word/styles.xml', 'w:docDefaults', 'w:docDefaultz');
  const result = await run(zip, { ...nodeEnv, schemaPrune: false });
  assert.ok(!codes(result).includes('SCHEMA_PRUNED'), JSON.stringify(codes(result)));
});
