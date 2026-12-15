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
const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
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
  assert.deepEqual(result, { removed: 0, filled: 0, moved: 0, renamed: 0 });
});

test('a cell that holds two values is split in two, as when the tag between two cells was lost', () => {
  const { result, text } = prune(`<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v><v>2</v></c></row></sheetData></worksheet>`);
  assert.equal(text, `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v></c><c><v>2</v></c></row></sheetData></worksheet>`);
  assert.equal(result.moved, 1);
  assert.equal(result.removed, 0);
});

test('a cell that holds four values is split into four cells in the same order', () => {
  const { text } = prune(`<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v><v>2</v><v/><v>4</v></c></row></sheetData></worksheet>`);
  assert.equal(text, `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v></c><c><v>2</v></c><c><v/></c><c><v>4</v></c></row></sheetData></worksheet>`);
});

test('a cell inside a cell is moved out after it, as when a close tag was lost', () => {
  const { result, text } = prune(`<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v><c r="B1"><v>2</v></c></c></row></sheetData></worksheet>`);
  assert.equal(text, `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>`);
  assert.equal(result.moved, 1);
});

test('a run directly in a text body and text directly in a paragraph are wrapped, as when an open tag was lost', () => {
  const body = (inner) => `<p:sld xmlns:a="${A}" xmlns:p="${P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody>${inner}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const { result, text } = prune(body('<a:bodyPr/><a:r><a:rPr lang="en-US"/><a:t>Business</a:t></a:r><a:p><a:pPr algn="ctr"/><a:t>Services</a:t></a:p>'));
  assert.equal(text, body('<a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>Business</a:t></a:r></a:p><a:p><a:pPr algn="ctr"/><a:r><a:t>Services</a:t></a:r></a:p>'));
  assert.equal(result.moved, 2);
});

test('an element whose prefix the damage cut is given its prefix back, and moved where it belongs', () => {
  const { result, text } = prune(`<p:sld xmlns:a="${A}" xmlns:p="${P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:endParaRPr lang="en-US"><a:solidFill><a:schemeClr val="dk1"/><alatin typeface="Calibri"/></a:solidFill></a:endParaRPr></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
  assert.ok(text.includes('<a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:latin typeface="Calibri"/></a:endParaRPr>'), text);
  assert.equal(result.renamed, 1);
  assert.equal(result.moved, 1);
});

test('an element in no namespace that cannot be named is removed when it holds no text, and kept when it does', () => {
  const { result, text } = prune(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>a</w:t></w:r><zzqq/><qqzz>words</qqzz></w:p></w:body></w:document>`);
  assert.ok(!text.includes('zzqq'));
  assert.ok(text.includes('<qqzz>words</qqzz>'));
  assert.equal(result.removed, 1);
});

test('a worksheet whose body became one element of a damaged name with junk text gets an empty sheet data instead', () => {
  const sheet = (inner) => `<worksheet xmlns="${S}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${inner}</worksheet>`;
  const { result, text } = prune(sheet('<sheetDaeultf>troocro eodbgroocr=ttoh\uFFFD=;W</sheetDaeultf>'));
  assert.equal(text, sheet('<sheetData/>'));
  assert.equal(result.removed, 1);
  assert.equal(result.filled, 1);
});

test('text under a worksheet child that can hold it is not touched, and a worksheet with its body is left alone', () => {
  const keep = `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>words</t></is></c></row></sheetData></worksheet>`;
  assert.equal(prune(keep).text, keep);
  const inner = `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1"/><bogusText>keep me</bogusText></row></sheetData></worksheet>`;
  assert.ok(prune(inner).text.includes('<bogusText>keep me</bogusText>'));
});

test('a misplaced element that holds text is not moved when no place keeps the text in order', () => {
  const source = `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>a</w:t><w:p><w:r><w:t>b</w:t></w:r></w:p><w:t>c</w:t></w:r></w:p></w:body></w:document>`;
  const { text } = prune(source);
  assert.ok(text.indexOf('>a<') < text.indexOf('>b<') && text.indexOf('>b<') < text.indexOf('>c<'), text);
});

test('a required leaf element the filler adds gets a text value of its type', () => {
  const AP = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
  const VT = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
  const { text } = prune(`<Properties xmlns="${AP}" xmlns:vt="${VT}"><HeadingPairs><vt:vector size="1" baseType="variant"/></HeadingPairs></Properties>`);
  assert.match(text, /<vt:vector size="1" baseType="variant"><vt:(\w+)>[^<]+<\/vt:\1><\/vt:vector>/);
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
