import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { parseTree, serializeTree, documentElement } from '../js/core/xml-repair.js';
import { SCHEMA_VALUES } from '../js/core/data/schema-values.js';
import { valueFits, repairValue, defaultValue, fixTree, problemsOf } from '../js/core/schema-values.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { docxEntries } from './fixtures.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function fix(text) {
  const tree = parseTree(text);
  const result = fixTree(SCHEMA_VALUES, tree);
  return { result, text: serializeTree(tree) };
}

function specOf(ns, element, attribute) {
  return SCHEMA_VALUES.attributesOf(ns, element).get(`|${attribute}`) || SCHEMA_VALUES.attributesOf(ns, element).get(`${ns}|${attribute}`);
}

test('the value rules come from the SDK schema and read back as rules', () => {
  assert.equal(SCHEMA_VALUES.source.repo, 'dotnet/Open-XML-SDK');
  const themeColor = specOf(W, 'color', 'themeColor').spec;
  assert.equal(valueFits(SCHEMA_VALUES, themeColor, 'accent1'), true);
  assert.equal(valueFits(SCHEMA_VALUES, themeColor, 'accenl1'), false);
  const width = specOf(W, 'pgSz', 'w').spec;
  assert.equal(valueFits(SCHEMA_VALUES, width, '12240'), true);
  assert.equal(valueFits(SCHEMA_VALUES, width, '12240x1'), false);
  assert.equal(valueFits(SCHEMA_VALUES, width, '-1'), false);
  assert.equal(valueFits(SCHEMA_VALUES, width, '4294967296'), false);
  const paragraphId = specOf(W, 'p', 'rsidR');
  assert.equal(valueFits(SCHEMA_VALUES, paragraphId.spec, '00AB12CD'), true);
  assert.equal(valueFits(SCHEMA_VALUES, paragraphId.spec, '00AB12CDEF'), false);
  assert.equal(valueFits(SCHEMA_VALUES, paragraphId.spec, '00AB12CZ'), false);
});

test('a damaged value is brought to the nearest valid one, or not guessed', () => {
  const themeColor = specOf(W, 'color', 'themeColor').spec;
  assert.equal(repairValue(SCHEMA_VALUES, themeColor, 'accenl1'), 'accent1');
  assert.equal(repairValue(SCHEMA_VALUES, themeColor, 'accent1/><w:x'), 'accent1');
  assert.equal(repairValue(SCHEMA_VALUES, themeColor, 'zzzzzzzz'), null);
  const width = specOf(W, 'pgSz', 'w').spec;
  assert.equal(repairValue(SCHEMA_VALUES, width, '12240<w:pgMar w:'), '12240');
  assert.equal(repairValue(SCHEMA_VALUES, width, 'ao'), null);
  const boolean = specOf(W, 'spacing', 'afterAutospacing').spec;
  assert.equal(repairValue(SCHEMA_VALUES, boolean, 'truu'), 'true');
  assert.equal(defaultValue(SCHEMA_VALUES, boolean), 'false');
  assert.equal(defaultValue(SCHEMA_VALUES, width), '0');
});

test('a damaged identifier of the GUID form is repaired when at most two characters are wrong', () => {
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const field = specOf(A, 'fld', 'id').spec;
  assert.equal(valueFits(SCHEMA_VALUES, field, '{C197D92B-3FAD-4A6B-9C1E-0123456789AB}'), true);
  assert.equal(valueFits(SCHEMA_VALUES, field, '{C197D92B-/FAD-4A6B-9C1E-0123456789AB}'), false);
  assert.equal(repairValue(SCHEMA_VALUES, field, '{C197D92B-/FAD-4A6B-9C1E-0123456789AB}'), '{C197D92B-0FAD-4A6B-9C1E-0123456789AB}');
  assert.equal(repairValue(SCHEMA_VALUES, field, '{C197D92B-3FAD-4A6B-9C1E-0123456789AB'), null);
  assert.equal(repairValue(SCHEMA_VALUES, field, '{CZZZD92B-/FAD-4A6B-9C1E-0123456789AB}'), null);
  assert.equal(defaultValue(SCHEMA_VALUES, field), '{00000000-0000-0000-0000-000000000000}');
});

test('attribute names are restored when one name is clearly meant, and dropped otherwise', () => {
  const { result, text } = fix(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:rPr><w:color w:val="243F60" w:themeColov="accent1"/></w:rPr></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:hh="15840" w:wxyzq="1"/></w:sectPr></w:body></w:document>`);
  assert.match(text, /<w:color w:val="243F60" w:themeColor="accent1"\/>/);
  assert.match(text, /<w:pgSz w:w="12240" w:h="15840"\/>/);
  assert.equal(result.renamed, 2);
  assert.equal(result.removed, 1);
});

test('a name is never moved onto an attribute the element already has', () => {
  const { text } = fix(`<w:document xmlns:w="${W}"><w:body><w:sectPr><w:pgSz w:w="12240" w:wi="1"/></w:sectPr></w:body></w:document>`);
  assert.match(text, /<w:pgSz w:w="12240"\/>/);
});

test('damaged values: an enumeration snaps, a number keeps its digits, an unfixable optional value goes, a required one is reset', () => {
  const { result, text } = fix(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:rPr><w:color w:val="000000" w:themeColor="accenl2"/></w:rPr></w:r></w:p><w:sectPr><w:pgSz w:w="12240ab" w:h="zz"/><w:pgMar w:top="1440" w:left="nope"/></w:sectPr><w:p><w:pPr><w:tabs><w:tab w:val="qqqqqq" w:pos="720"/></w:tabs></w:pPr></w:p></w:body></w:document>`);
  assert.match(text, /w:themeColor="accent2"/);
  assert.match(text, /<w:pgSz w:w="12240" \/>|<w:pgSz w:w="12240"\/>/);
  assert.doesNotMatch(text, /w:left="nope"/);
  assert.match(text, /<w:tab w:val="[a-z]+" w:pos="720"\/>/);
  assert.equal(result.snapped, 2);
  assert.ok(result.removed >= 2);
  assert.equal(result.defaulted, 1);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(text)).filter((item) => item.attr !== 'w:left'), []);
});

const X = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

test('numeric limits come from the schema facets and from the SDK semantic rules', () => {
  const copies = specOf(X, 'pageSetup', 'copies').spec;
  assert.equal(valueFits(SCHEMA_VALUES, copies, '1'), true);
  assert.equal(valueFits(SCHEMA_VALUES, copies, '32767'), true);
  assert.equal(valueFits(SCHEMA_VALUES, copies, '0'), false);
  assert.equal(valueFits(SCHEMA_VALUES, copies, '32768'), false);
  const row = specOf(X, 'row', 'r').spec;
  assert.equal(valueFits(SCHEMA_VALUES, row, '1048576'), true);
  assert.equal(valueFits(SCHEMA_VALUES, row, '1048577'), false);
  const countBy = specOf(W, 'lnNumType', 'countBy').spec;
  assert.equal(valueFits(SCHEMA_VALUES, countBy, '0'), false);
  assert.equal(valueFits(SCHEMA_VALUES, countBy, '100'), true);
  assert.equal(valueFits(SCHEMA_VALUES, countBy, '101'), false);
  const hole = specOf(C, 'holeSize', 'val').spec;
  assert.equal(valueFits(SCHEMA_VALUES, hole, '50'), true);
  assert.equal(valueFits(SCHEMA_VALUES, hole, '91'), false);
  const top = specOf(W, 'pgMar', 'top').spec;
  assert.equal(valueFits(SCHEMA_VALUES, top, '-1440'), true);
  assert.equal(valueFits(SCHEMA_VALUES, top, '31681'), false);
});

test('a semantic limit only applies to a plain unsigned number, as the SDK reads it', () => {
  const fitToWidth = specOf(X, 'pageSetup', 'fitToWidth').spec;
  assert.equal(valueFits(SCHEMA_VALUES, fitToWidth, '32767'), true);
  assert.equal(valueFits(SCHEMA_VALUES, fitToWidth, '32768'), false);
  assert.equal(valueFits(SCHEMA_VALUES, fitToWidth, ' 32768 '), true);
});

test('an out-of-range value is clamped when it is required, dropped when it is optional, and a default always fits', () => {
  const hole = specOf(C, 'holeSize', 'val').spec;
  assert.equal(defaultValue(SCHEMA_VALUES, hole), '1');
  assert.equal(defaultValue(SCHEMA_VALUES, specOf(X, 'pageSetup', 'copies').spec), '1');
  const chart = fix(`<c:chartSpace xmlns:c="${C}"><c:chart><c:plotArea><c:doughnutChart><c:holeSize val="0"/></c:doughnutChart></c:plotArea></c:chart></c:chartSpace>`);
  assert.match(chart.text, /<c:holeSize val="1"\/>/);
  assert.equal(chart.result.defaulted, 1);
  const tall = fix(`<c:chartSpace xmlns:c="${C}"><c:chart><c:plotArea><c:doughnutChart><c:holeSize val="200"/></c:doughnutChart></c:plotArea></c:chart></c:chartSpace>`);
  assert.match(tall.text, /<c:holeSize val="90"\/>/);
  const sheet = fix(`<worksheet xmlns="${X}"><pageSetup orientation="portrait" copies="0" horizontalDpi="0" verticalDpi="300"/></worksheet>`);
  assert.match(sheet.text, /<pageSetup orientation="portrait" verticalDpi="300"\/>/);
  assert.equal(sheet.result.removed, 2);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(sheet.text)), []);
});

test('an element name that two parts define differently is read by its parent: a cell is not a calculation chain cell', () => {
  const cell = SCHEMA_VALUES.attributesOf(X, 'c', 'row').get('|t');
  const chain = SCHEMA_VALUES.attributesOf(X, 'c', 'calcChain').get('|t');
  assert.equal(cell.spec[0], 'e');
  assert.equal(chain.spec[0], 'b');
  assert.equal(SCHEMA_VALUES.attributesOf(X, 'c').get('|t').spec[0], 'o');
  const sheet = `<worksheet xmlns="${X}"><sheetData><row r="1"><c r="A1" t="1"/><c r="B1" t="n"/></row></sheetData></worksheet>`;
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(sheet)).map((entry) => entry.attr), ['t']);
  const calc = `<calcChain xmlns="${X}"><c r="A1" i="1" t="1"/></calcChain>`;
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(calc)), []);
});

test('a damaged cell type is dropped and a calculation chain cell with the same attribute is left alone', () => {
  const sheet = fix(`<worksheet xmlns="${X}"><sheetData><row r="1"><c r="A1" t="ns&quot;"><v>1</v></c></row></sheetData></worksheet>`);
  assert.doesNotMatch(sheet.text, /ns&quot;/);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(sheet.text)), []);
  const calc = fix(`<calcChain xmlns="${X}"><c r="A1" i="1" t="1"/></calcChain>`);
  assert.match(calc.text, /<c r="A1" i="1" t="1"\/>/);
});

test('attributes of ignorable namespaces, unknown namespaces, extension lists and unknown elements are left as they are', () => {
  const source = `<w:document xmlns:w="${W}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w99="urn:vendor:w99" xmlns:x="urn:x" mc:Ignorable="w99"><w:body><w:p w99:foo="1" x:bar="2" zzz="3"><w:r><w:t>text</w:t></w:r></w:p><x:thing a="1" b="2"/><w:extLst><w:ext uri="u"><w:pgSz w:wxyz="1"/></w:ext></w:extLst></w:body></w:document>`;
  const { result, text } = fix(source);
  assert.match(text, /w99:foo="1" x:bar="2"/);
  assert.match(text, /<x:thing a="1" b="2"\/>/);
  assert.match(text, /<w:pgSz w:wxyz="1"\/>/);
  assert.doesNotMatch(text, / zzz=/);
  assert.equal(result.removed, 1);
});

test('xmlns declarations and xml:space are never touched', () => {
  const source = `<w:document xmlns:w="${W}" xmlns:r="urn:r"><w:body><w:p><w:r><w:t xml:space="preserve"> text </w:t></w:r></w:p></w:body></w:document>`;
  const { result, text } = fix(source);
  assert.equal(text, source);
  assert.deepEqual(result, { renamed: 0, snapped: 0, defaulted: 0, removed: 0, textSnapped: 0, textReset: 0, extensionsDropped: 0 });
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

function entriesWith(change) {
  return docxEntries().map(([name, content]) => (name === 'word/document.xml' ? [name, change(content)] : [name, content]));
}

const withColor = (content) => content.replace('<w:body>', '<w:body><w:p><w:r><w:rPr><w:color w:val="243F60" w:themeColor="accent1"/></w:rPr><w:t>colored</w:t></w:r></w:p>').replace('</w:body>', '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body>');

async function run(bytes) {
  const copy = bytes.slice();
  return runPipeline({ name: 'sample.docx', size: copy.length, buffer: copy.buffer }, nodeEnv);
}

function documentOf(result) {
  const bytes = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return strFromU8(unzipSync(bytes)['word/document.xml']);
}

const codes = (result) => result.findings.map((entry) => entry.code);

test('a part that lost bytes gets its damaged attribute names and values back, and a second read finds no problem', async () => {
  let zip = storedZip(entriesWith(withColor));
  zip = flipStored(zip, 'word/document.xml', 'w:themeColor="accent1"', 'w:themeColov="accent1"');
  zip = flipStored(zip, 'word/document.xml', 'w:h="15840"', 'w:h="1x840"');
  const first = await run(zip);
  assert.ok(codes(first).includes('ATTR_NAMES_FIXED'), JSON.stringify(codes(first)));
  const text = documentOf(first);
  assert.match(text, /<w:color w:val="243F60" w:themeColor="accent1"\/>/);
  assert.match(text, /<w:pgSz w:w="12240"\/>/);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(text)), []);
  assert.ok(text.includes('colored'));
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('the same attribute damage in a part whose data is intact is not touched', async () => {
  const zip = storedZip(entriesWith((content) => withColor(content).replace('w:themeColor="accent1"', 'w:themeColov="accent1"')));
  const result = await run(zip);
  assert.ok(!codes(result).some((code) => code.startsWith('ATTR_')), JSON.stringify(codes(result)));
});

test('the repaired text of every fixture part stays identical when the fixer finds nothing to do', async () => {
  const zip = storedZip(entriesWith(withColor));
  const damaged = flipStored(zip, 'word/document.xml', 'colored', 'colorXd');
  const result = await run(damaged);
  assert.ok(!codes(result).some((code) => code.startsWith('ATTR_')), JSON.stringify(codes(result)));
  assert.ok(documentOf(result).includes('colorXd'));
  const tree = parseTree(documentOf(result));
  assert.ok(documentElement(tree));
});

function glossaryEntries() {
  const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const wml = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  const entries = docxEntries().map(([name, content]) => {
    if (name === '[Content_Types].xml') return [name, content.replace('</Types>', `<Override PartName="/word/glossary/document.xml" ContentType="${wml}document.glossary+xml"/><Override PartName="/word/glossary/styles.xml" ContentType="${wml}styles+xml"/></Types>`)];
    if (name === 'word/_rels/document.xml.rels') return [name, content.replace('</Relationships>', `<Relationship Id="rId9" Type="${rel}glossaryDocument" Target="glossary/document.xml"/></Relationships>`)];
    return [name, content];
  });
  entries.push(['word/glossary/document.xml', `${decl}<w:glossaryDocument xmlns:w="${W}"><w:docParts/></w:glossaryDocument>`]);
  entries.push(['word/glossary/_rels/document.xml.rels', `${decl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}styles" Target="styles.xml"/></Relationships>`]);
  entries.push(['word/glossary/styles.xml', `${decl}<w:styles xmlns:w="${W}"><w:latentStyles w:defLockedState="0" w:count="2"><w:lsdException w:name="Normal" w:qFormat="1"/><w:lsdException w:name="heading 1" w:uiPriority="9"/></w:latentStyles></w:styles>`]);
  return entries;
}

test('a damaged glossary part is fitted like the part of the same name in the document', async () => {
  const zip = flipStored(storedZip(glossaryEntries()), 'word/glossary/styles.xml', 'w:qFormat="1"', 'w:qFormat="7"');
  const result = await run(zip);
  const parts = unzipSync(new Uint8Array(result.output.bytes));
  const styles = strFromU8(parts['word/glossary/styles.xml']);
  assert.doesNotMatch(styles, /qFormat="7"/);
  assert.match(styles, /w:name="heading 1"/);
  assert.ok(codes(result).includes('ATTR_DROPPED') || codes(result).includes('ATTR_VALUES_FIXED'), JSON.stringify(codes(result)));
});

const AP = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
const VT = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const CDR = 'http://schemas.openxmlformats.org/drawingml/2006/chartDrawing';

test('the text of a leaf element is checked against the type the SDK gives it', () => {
  const rule = (ns, local) => SCHEMA_VALUES.textOf(ns, local);
  assert.ok(rule(AP, 'TotalTime') && rule(AP, 'ScaleCrop') && rule(VT, 'i1'));
  assert.equal(rule(AP, 'Application'), null);
  assert.equal(valueFits(SCHEMA_VALUES, rule(AP, 'TotalTime'), '12'), true);
  assert.equal(valueFits(SCHEMA_VALUES, rule(AP, 'TotalTime'), '2late.Os7'), false);
  assert.equal(valueFits(SCHEMA_VALUES, rule(AP, 'TotalTime'), ''), false);
  assert.equal(valueFits(SCHEMA_VALUES, rule(VT, 'i1'), '300'), false);
  assert.equal(valueFits(SCHEMA_VALUES, rule(CDR, 'x'), '0.5'), true);
  assert.equal(valueFits(SCHEMA_VALUES, rule(CDR, 'x'), '1.5'), false);
});

test('a damaged leaf text is snapped, clamped or reset, and what is valid is not touched', () => {
  const source = `<Properties xmlns="${AP}" xmlns:vt="${VT}"><Application>Microsoft Excel</Application><TotalTime>2late.Os7</TotalTime><ScaleCrop>fals</ScaleCrop><Pages>7</Pages><HeadingPairs><vt:vector size="1" baseType="variant"><vt:i1/></vt:vector></HeadingPairs></Properties>`;
  const { result, text } = fix(source);
  assert.match(text, /<Application>Microsoft Excel<\/Application>/);
  assert.match(text, /<TotalTime>0<\/TotalTime>/);
  assert.match(text, /<ScaleCrop>false<\/ScaleCrop>/);
  assert.match(text, /<Pages>7<\/Pages>/);
  assert.match(text, /<vt:i1>0<\/vt:i1>/);
  assert.equal(result.textSnapped, 1);
  assert.equal(result.textReset, 2);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(text)), []);
});

test('a leaf text outside its limits is clamped to the nearest one', () => {
  const source = `<cdr:relSizeAnchor xmlns:cdr="${CDR}"><cdr:from><cdr:x>1.5</cdr:x><cdr:y>0.25</cdr:y></cdr:from></cdr:relSizeAnchor>`;
  const { text } = fix(source);
  assert.match(text, /<cdr:x>1<\/cdr:x>/);
  assert.match(text, /<cdr:y>0.25<\/cdr:y>/);
});

test('problemsOf lists a leaf text that does not fit, and an element with children is not read as text', () => {
  const bad = parseTree(`<Properties xmlns="${AP}"><TotalTime>x</TotalTime></Properties>`);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, bad).map((p) => p.kind), ['text']);
  const holder = parseTree(`<Properties xmlns="${AP}"><TotalTime><b>x</b></TotalTime></Properties>`);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, holder), []);
});

function appPropertiesEntries() {
  const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const entries = docxEntries().map(([name, content]) => {
    if (name === '[Content_Types].xml') return [name, content.replace('</Types>', '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>')];
    if (name === '_rels/.rels') return [name, content.replace('</Relationships>', `<Relationship Id="rId9" Type="${rel}extended-properties" Target="docProps/app.xml"/></Relationships>`)];
    return [name, content];
  });
  entries.push(['docProps/app.xml', `${decl}<Properties xmlns="${AP}" xmlns:vt="${VT}"><Application>Seam test</Application><TotalTime>12</TotalTime><Words>100</Words><ScaleCrop>false</ScaleCrop></Properties>`]);
  return entries;
}

test('a damaged number or flag in the document properties is brought back to a value the format allows', async () => {
  let zip = flipStored(storedZip(appPropertiesEntries()), 'docProps/app.xml', '<TotalTime>12<', '<TotalTime>1x<');
  zip = flipStored(zip, 'docProps/app.xml', '<Words>100<', '<Words>9q9<');
  zip = flipStored(zip, 'docProps/app.xml', '<ScaleCrop>false<', '<ScaleCrop>falsx<');
  const result = await run(zip);
  const parts = unzipSync(new Uint8Array(result.output.bytes));
  const app = strFromU8(parts['docProps/app.xml']);
  assert.match(app, /<TotalTime>1<\/TotalTime>/);
  assert.match(app, /<Words>0<\/Words>/);
  assert.match(app, /<ScaleCrop>false<\/ScaleCrop>/);
  assert.match(app, /<Application>Seam test<\/Application>/);
  assert.ok(codes(result).includes('TEXT_VALUES_FIXED') && codes(result).includes('TEXT_RESET'), JSON.stringify(codes(result)));
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(app)), []);
});

const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';

function settingsWith(body) {
  return `<w:settings xmlns:w="${W}" xmlns:mc="${MC}" xmlns:w15="${W15}" mc:Ignorable="w15">${body}</w:settings>`;
}

test('values in a known extension namespace are checked even when mc:Ignorable lists it', () => {
  const bad = parseTree(settingsWith('<w15:docId w15:val="{5"/>'));
  assert.deepEqual(problemsOf(SCHEMA_VALUES, bad).map((p) => `${p.kind}:${p.element}`), ['value:w15:docId']);
  const good = parseTree(settingsWith('<w15:docId w15:val="{5E0A7425-DEDF-4250-A25D-F8DA1474B32A}"/>'));
  assert.deepEqual(problemsOf(SCHEMA_VALUES, good), []);
  const undeclared = parseTree(`<w:numbering xmlns:w="${W}" xmlns:mc="${MC}" xmlns:w15="${W15}" mc:Ignorable="w15"><w:abstractNum w:abstractNumId="0" w15:restartNumberingAfterBreak="0"/></w:numbering>`);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, undeclared), []);
});

test('an extension element whose value cannot be recovered is dropped, and a recoverable one is snapped', () => {
  const source = settingsWith('<w:zoom w:percent="100"/><w15:docId w15:val="{5"/><w15:docId w15:val="{5E0A7425-dedf-4250-a25d-f8da1474b32a}"/><w15:docId w15:val="{5u"/>');
  const { result, text } = fix(source);
  assert.equal(result.extensionsDropped, 2);
  assert.equal(result.snapped, 1);
  assert.match(text, /<w:zoom w:percent="100"\/>/);
  assert.equal((text.match(/<w15:docId/g) || []).length, 1);
  assert.match(text, /w15:val="\{5E0A7425-DEDF-4250-A25D-F8DA1474B32A\}"/);
  assert.deepEqual(problemsOf(SCHEMA_VALUES, parseTree(text)), []);
});

test('a template reference that only becomes readable after the names are fitted is swept as well', async () => {
  const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const wml = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  const entries = docxEntries().map(([name, content]) => {
    if (name === '[Content_Types].xml') return [name, content.replace('</Types>', `<Override PartName="/word/settings.xml" ContentType="${wml}settings+xml"/></Types>`)];
    if (name === 'word/_rels/document.xml.rels') return [name, content.replace('</Relationships>', `<Relationship Id="rId9" Type="${rel}settings" Target="settings.xml"/></Relationships>`)];
    return [name, content];
  });
  entries.push(['word/settings.xml', `${decl}<w:settings xmlns:w="${W}" xmlns:r="${rel.slice(0, -1)}"><w:zoom w:percent="100"/><w:attachedTemplate r:id="rId7"/><w:defaultTabStop w:val="720"/></w:settings>`]);
  const zip = flipStored(storedZip(entries), 'word/settings.xml', 'attachedTemplate', 'attacbedTemplate');
  const result = await run(zip);
  const out = strFromU8(unzipSync(new Uint8Array(result.output.bytes))['word/settings.xml']);
  assert.doesNotMatch(out, /attac[bh]edTemplate/);
  assert.match(out, /<w:defaultTabStop w:val="720"\/>/);
  const codesOf = result.findings.map((f) => f.code);
  assert.ok(codesOf.includes('REF_REMOVED'), JSON.stringify(codesOf));
  assert.ok(!codesOf.includes('REF_DANGLING'), JSON.stringify(codesOf));
});

test('a long enumeration name with a few damaged characters is snapped to the one name it can be', () => {
  const spec = specOf(W, 'compatSetting', 'name').spec;
  assert.equal(repairValue(SCHEMA_VALUES, spec, 'useWord2013Trac a9ttomHyphenation'), 'useWord2013TrackBottomHyphenation');
  assert.equal(repairValue(SCHEMA_VALUES, spec, 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), null);
});

const DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const W_STRICT = 'http://purl.oclc.org/ooxml/wordprocessingml/main';

test('an attribute that takes a number or a GUID is checked against both forms', () => {
  const spec = specOf(DGM, 'pt', 'modelId').spec;
  assert.equal(spec[0], 'u');
  assert.equal(valueFits(SCHEMA_VALUES, spec, '{43C7E613-8B0F-4725-9E7E-A67C0AF6778D}'), true);
  assert.equal(valueFits(SCHEMA_VALUES, spec, '12'), true);
  assert.equal(valueFits(SCHEMA_VALUES, spec, '{43C7E613-8B0F-4725-9E7E7A67C0AF6778D}'), false);
  assert.equal(valueFits(SCHEMA_VALUES, spec, 'abc'), false);
});

test('a damaged GUID inside a union is repaired by one dash or one junk character, and a number keeps its digits', () => {
  const spec = specOf(DGM, 'pt', 'modelId').spec;
  assert.equal(repairValue(SCHEMA_VALUES, spec, '{43C7E613-8B0F-4725-9E7E7A67C0AF6778D}'), '{43C7E613-8B0F-4725-9E7E-A67C0AF6778D}');
  assert.equal(repairValue(SCHEMA_VALUES, spec, '{18E54FD5-A680-43EE-9170-A437FFF855E9}n'), '{18E54FD5-A680-43EE-9170-A437FFF855E9}');
  assert.equal(repairValue(SCHEMA_VALUES, spec, '{F15BAEF5-EAC5-4DF6-BE98d='), null);
  assert.equal(repairValue(SCHEMA_VALUES, spec, '12x'), '12');
});

test('a point or connection id that cannot be recovered gets a fresh unique id, and an optional one is removed', () => {
  const { result, text } = fix(`<dgm:dataModel xmlns:dgm="${DGM}"><dgm:ptLst><dgm:pt modelId="{F15BAEF5-EAC5-4DF6-BE98d=" cxnId="{zz"/><dgm:pt modelId="{3B00CC18-81Four &lt;Relationships" /><dgm:pt modelId="{43C7E613-8B0F-4725-9E7E-A67C0AF6778D}"/></dgm:ptLst></dgm:dataModel>`);
  const ids = [...text.matchAll(/modelId="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.equal(valueFits(SCHEMA_VALUES, specOf(DGM, 'pt', 'modelId').spec, id), true, id);
  assert.equal(ids[2], '{43C7E613-8B0F-4725-9E7E-A67C0AF6778D}');
  assert.doesNotMatch(text, /cxnId/);
  assert.equal(result.defaulted, 2);
  assert.equal(problemsOf(SCHEMA_VALUES, parseTree(text)).length, 0);
});

test('a measure that is a number or a percentage is checked in the main namespace and left alone in the strict one', () => {
  const doc = (ns, w) => `<w:tblPr xmlns:w="${ns}"><w:tblW w:w="${w}" w:type="dxa"/></w:tblPr>`;
  assert.equal(fix(doc(W, '720x')).text, doc(W, '720'));
  assert.equal(fix(doc(W, '50%')).text, doc(W, '50%'));
  assert.equal(fix(doc(W, '5.40pt')).text, `<w:tblPr xmlns:w="${W}"><w:tblW w:type="dxa"/></w:tblPr>`);
  assert.equal(fix(doc(W_STRICT, '5.40pt')).text, doc(W_STRICT, '5.40pt'));
  assert.equal(problemsOf(SCHEMA_VALUES, parseTree(doc(W_STRICT, '5.40pt'))).length, 0);
});

test('a colour value is auto or three bytes of hex, and a damaged one is cut, snapped to auto or reset to auto', () => {
  const spec = specOf(W, 'color', 'val').spec;
  assert.equal(spec[0], 'u');
  for (const good of ['auto', 'FF00AA', 'ff00aa']) assert.equal(valueFits(SCHEMA_VALUES, spec, good), true, good);
  for (const bad of ['FFFFgF', '22', 'jorHAnsi', 'FF00AA11']) assert.equal(valueFits(SCHEMA_VALUES, spec, bad), false, bad);
  assert.equal(repairValue(SCHEMA_VALUES, spec, 'aut0'), 'auto');
  assert.equal(repairValue(SCHEMA_VALUES, spec, 'FF00AA11'), 'FF00AA');
  assert.equal(repairValue(SCHEMA_VALUES, spec, 'jorHAnsi'), null);
  const damaged = `<w:rPr xmlns:w="${W}"><w:color w:val="jorHAnsi"/><w:sz w:val="22"/></w:rPr>`;
  assert.equal(fix(damaged).text, damaged.replace('jorHAnsi', 'auto'));
  const healthy = `<w:rPr xmlns:w="${W}"><w:color w:val="1F3864" w:themeColor="text2"/></w:rPr>`;
  assert.equal(fix(healthy).text, healthy);
});
