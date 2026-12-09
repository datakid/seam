import { test, assert, eq, env } from './harness.js';
import { docxEntries, xlsxEntries, pptxEntries, pack } from './fixtures.js';
import { runPipeline } from '../js/core/pipeline.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const OFFICE = 'application/vnd.openxmlformats-officedocument.';

async function run(name, bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer }, env);
}

function overrides(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const text = strFromU8(unzipSync(out)['[Content_Types].xml']);
  const map = new Map();
  for (const m of text.matchAll(/<Override\s[^>]*>/g)) map.set(/PartName="([^"]*)"/.exec(m[0])[1], /ContentType="([^"]*)"/.exec(m[0])[1]);
  return map;
}

function addRel(entries, relsPath, id, type, target) {
  return entries.map(([name, content]) => (name === relsPath ? [name, content.replace('</Relationships>', `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`)] : [name, content]));
}

test('content types: a part at a non-standard path gets the type its relationship names', async () => {
  const entries = addRel(docxEntries(), '_rels/.rels', 'rId9', `${R}custom-properties`, 'docProps/extra-custom.xml');
  entries.push(['docProps/extra-custom.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>']);
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  eq(overrides(result).get('/docProps/extra-custom.xml'), `${OFFICE}custom-properties+xml`);
  assert(result.findings.map((f) => f.code).includes('CT_OVERRIDE_ADDED'), 'added');
});

test('content types: a corrupted specific type is corrected to the one the relationship names', async () => {
  const entries = docxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('core-properties+xml', 'core-propertieZ+xml')] : [name, content]));
  assert(entries.some(([n]) => n === 'docProps/core.xml'), 'fixture has core.xml');
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  eq(overrides(result).get('/docProps/core.xml'), 'application/vnd.openxmlformats-package.core-properties+xml');
  assert(result.findings.map((f) => f.code).includes('CT_OVERRIDE_FIXED'), 'fixed');
});

test('content types: a worksheet typed as a chartsheet is corrected through the workbook relationship', async () => {
  const entries = xlsxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace(/(PartName="\/xl\/worksheets\/sheet1.xml" ContentType=")[^"]*(")/, `$1${OFFICE}spreadsheetml.chartsheet+xml$2`)] : [name, content]));
  const result = await run('sample.xlsx', pack(entries));
  eq(result.outcome, 'repaired');
  eq(overrides(result).get('/xl/worksheets/sheet1.xml'), `${OFFICE}spreadsheetml.worksheet+xml`);
});

test('content types: a pptx slide typed as a layout is corrected through the presentation relationship', async () => {
  const entries = pptxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace(/(PartName="\/ppt\/slides\/slide1.xml" ContentType=")[^"]*(")/, `$1${OFFICE}presentationml.slideLayout+xml$2`)] : [name, content]));
  const result = await run('sample.pptx', pack(entries));
  eq(result.outcome, 'repaired');
  eq(overrides(result).get('/ppt/slides/slide1.xml'), `${OFFICE}presentationml.slide+xml`);
});

test('content types: a relationship type the registry does not know changes nothing', async () => {
  const entries = addRel(docxEntries(), '_rels/.rels', 'rId9', 'http://example.com/relationships/mystery', 'docProps/mystery.xml');
  entries.push(['docProps/mystery.xml', '<?xml version="1.0" encoding="UTF-8"?><mystery/>']);
  const result = await run('sample.docx', pack(entries));
  eq(result.findings.map((f) => f.code).filter((c) => c.startsWith('CT_')), []);
});

test('content types: a healthy package is left alone by the relationship pass', async () => {
  for (const [name, entries] of [['sample.docx', docxEntries()], ['sample.xlsx', xlsxEntries()], ['sample.pptx', pptxEntries()]]) {
    const result = await run(name, pack(entries));
    eq(result.outcome, 'noProblems', name);
  }
});

test('content types: an OLE object that is a legacy workbook keeps its own type', async () => {
  const entries = addRel(xlsxEntries(), 'xl/_rels/workbook.xml.rels', 'rId9', `${R}oleObject`, 'embeddings/old.xls').map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('</Types>', '<Default Extension="xls" ContentType="application/vnd.ms-excel"/></Types>')] : [name, content]));
  entries.push(['xl/embeddings/old.xls', 'legacy workbook bytes']);
  const result = await run('sample.xlsx', pack(entries));
  eq(result.outcome, 'noProblems');
  eq(result.findings.map((f) => f.code), []);
});

function withContentTypes(entries, edit) {
  return entries.map(([name, content]) => (name === '[Content_Types].xml' ? [name, edit(content)] : [name, content]));
}

function typesText(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return strFromU8(unzipSync(out)['[Content_Types].xml']);
}

function everyEntryIsValid(text) {
  const entries = [...text.matchAll(/<(Default|Override)\b([^>]*)\/>/g)];
  assert(entries.length > 0, 'has entries');
  const names = new Set();
  for (const [, kind, attrs] of entries) {
    const pairs = [...attrs.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    const allowed = kind === 'Default' ? ['Extension', 'ContentType'] : ['PartName', 'ContentType'];
    eq(pairs.map(([n]) => n).sort(), allowed.slice().sort(), `${kind} attributes`);
    const key = pairs.find(([n]) => n === allowed[0])[1].toLowerCase();
    assert(!names.has(`${kind}${key}`), `duplicate ${kind} ${key}`);
    names.add(`${kind}${key}`);
    assert(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(pairs.find(([n]) => n === 'ContentType')[1]), `content type of ${key}`);
  }
}

const GARBLED = [
  ['a Default with no extension', (t) => t.replace('<Default Extension="xml" ContentType="application/xml"/>', '<Default ContentType="application/xml"/>')],
  ['a Default with a garbled content type', (t) => t.replace(/(<Default Extension="rels" ContentType=")[^"]*(")/, '$1application/vnd.openxmlformats.-officedocumntT.presntTtion/ml.pritenrSettng=s$2')],
  ['a Default with a stray attribute', (t) => t.replace('<Default Extension="xml" ContentType="application/xml"/>', '<Default Extension="xml" ContentType="application/xml" PartNam="a/docProps/ppl.mlf"/>')],
  ['a duplicate Default extension', (t) => t.replace('<Default Extension="xml" ContentType="application/xml"/>', '<Default Extension="xml" ContentType="application/xml"/><Default Extension="XML" ContentType="text/xml"/>')],
  ['an unknown element', (t) => t.replace('</Types>', '<Foo Bar="1"/></Types>')],
  ['an Override with no part name', (t) => t.replace('</Types>', '<Override ContentType="application/xml"/></Types>')]
];

for (const [label, edit] of GARBLED) {
  for (const [key, entries] of [['docx', docxEntries], ['xlsx', xlsxEntries], ['pptx', pptxEntries]]) {
    test(`content types: ${label} is cleaned in a ${key}`, async () => {
      const result = await run(`sample.${key}`, pack(withContentTypes(entries(), edit)));
      eq(result.outcome, 'repaired');
      assert(result.findings.map((f) => f.code).includes('CT_ENTRIES_CLEANED'), 'cleaned');
      everyEntryIsValid(typesText(result));
    });
  }
}

test('content types: an override that names a non-ASCII part with percent-encoding is left alone', async () => {
  const entries = docxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('</Types>', '<Override PartName="/word/Cort%C3%A1zar.xml" ContentType="application/xml"/></Types>')] : [name, content]));
  entries.push(['word/Cortázar.xml', '<?xml version="1.0" encoding="UTF-8"?><note/>']);
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'noProblems');
  eq(result.findings.map((f) => f.code), []);
});

test('content types: a repair elsewhere keeps a percent-encoded override and its part as they were', async () => {
  const entries = withRelationshipTag(docxEntries(), 'Junk', 'Id="rId90"').map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('</Types>', '<Override PartName="/word/Cort%C3%A1zar.xml" ContentType="application/xml"/></Types>')] : [name, content]));
  entries.push(['word/Cortázar.xml', '<?xml version="1.0" encoding="UTF-8"?><note/>']);
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  assert(result.findings.some((f) => f.code === 'RELS_ELEMENT_FIXED'), 'the repair ran');
  assert(!result.findings.some((f) => f.code === 'CT_OVERRIDE_REMOVED' || f.code === 'CT_OVERRIDE_FIXED' || f.code === 'CT_REBUILT'), 'no content type finding');
  assert(overrides(result).has('/word/Cort%C3%A1zar.xml'), 'override kept as written');
  assert(Object.keys(files(result)).includes('word/Cortázar.xml'), 'part kept under its own name');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('content types: an override for a part with a space in its name, percent-encoded, is left alone', async () => {
  const entries = xlsxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('</Types>', '<Override PartName="/xl/my%20notes.xml" ContentType="application/xml"/></Types>')] : [name, content]));
  entries.push(['xl/my notes.xml', '<?xml version="1.0" encoding="UTF-8"?><note/>']);
  const result = await run('sample.xlsx', pack(entries));
  eq(result.outcome, 'noProblems');
});

test('content types: an override added for a non-ASCII part is written percent-encoded', async () => {
  const entries = addRel(docxEntries(), '_rels/.rels', 'rId9', `${R}custom-properties`, 'docProps/extra-%C3%BC.xml');
  entries.push(['docProps/extra-ü.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>']);
  const result = await run('sample.docx', pack(entries));
  const names = [...overrides(result).keys()];
  assert(names.includes('/docProps/extra-%C3%BC.xml'), `got ${names.filter((n) => n.includes('extra')).join(',')}`);
});

function flipLocalName(bytes, name, letterAt) {
  const needle = Array.from(new TextEncoder().encode(name));
  const out = bytes.slice();
  for (let i = 0; i + needle.length <= out.length; i++) {
    let same = true;
    for (let j = 0; j < needle.length && same; j++) same = out[i + j] === needle[j];
    if (same) {
      out[i + letterAt] ^= 0x20;
      return out;
    }
  }
  throw new Error('name not found');
}

function outputNames(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return Object.keys(unzipSync(out));
}

test('part names: a damaged zip whose local header spells a part differently from its references gets the referenced spelling', async () => {
  const damaged = flipLocalName(pack(docxEntries()), 'docProps/core.xml', 'docProps/'.length);
  const result = await run('sample.docx', damaged);
  eq(result.outcome, 'repaired');
  const names = outputNames(result);
  assert(names.includes('docProps/core.xml'), 'uses the referenced spelling');
  assert(!names.includes('docProps/Core.xml'), 'drops the damaged spelling');
  const fixed = result.findings.find((f) => f.code === 'PART_NAME_CASE_FIXED');
  assert(fixed && fixed.data.n === 1, 'one part reported');
  eq(overrides(result).get('/docProps/core.xml'), 'application/vnd.openxmlformats-package.core-properties+xml');
});

test('part names: the repaired output is stable', async () => {
  const damaged = flipLocalName(pack(docxEntries()), 'docProps/core.xml', 'docProps/'.length);
  const first = await run('sample.docx', damaged);
  const out = first.output.bytes instanceof Uint8Array ? first.output.bytes : new Uint8Array(first.output.bytes);
  const second = await run('sample.docx', out);
  eq(second.outcome, 'noProblems');
});

test('part names: an intact zip keeps the spelling its author used and gets no finding', async () => {
  const entries = docxEntries().map(([name, content]) => (name === 'docProps/core.xml' ? ['docProps/Core.xml', content] : [name, content]));
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'noProblems');
  assert(!result.findings.some((f) => f.code === 'PART_NAME_CASE_FIXED'), 'no case finding');
});

test('part names: matching spellings produce no finding', async () => {
  const result = await run('sample.docx', pack(docxEntries()));
  eq(result.outcome, 'noProblems');
  assert(!result.findings.some((f) => f.code === 'PART_NAME_CASE_FIXED'), 'no case finding');
});

test('part names: a part that nothing references keeps its name', async () => {
  const entries = docxEntries();
  entries.push(['word/Notes.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><x/>']);
  const result = await run('sample.docx', pack(entries));
  assert(!result.findings.some((f) => f.code === 'PART_NAME_CASE_FIXED'), 'no case finding');
});

function files(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const zipped = unzipSync(out);
  return Object.fromEntries(Object.keys(zipped).map((name) => [name, new TextDecoder().decode(zipped[name])]));
}

function withRelationshipTag(entries, tag, attributes) {
  return entries.map(([name, content]) => (name === 'word/_rels/document.xml.rels' ? [name, content.replace('</Relationships>', `<${tag} ${attributes}/></Relationships>`)] : [name, content]));
}

const LINK = 'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://example.com/" TargetMode="External"';

test('relationship lists: a damaged element name is corrected and the relationship is kept', async () => {
  const entries = withRelationshipTag(docxEntries(), 'Relationshxp', `Id="rId77" ${LINK}`);
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  const rels = files(result)['word/_rels/document.xml.rels'];
  assert(/<Relationship\s[^>]*Id="rId77"/.test(rels), 'relationship kept under its own name');
  assert(!rels.includes('Relationshxp'), 'damaged name gone');
  const fixed = result.findings.find((f) => f.code === 'RELS_ELEMENT_FIXED');
  assert(fixed && fixed.data.n === 1, 'reported once');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('relationship lists: an element that is not a relationship is removed', async () => {
  const entries = withRelationshipTag(docxEntries(), 'Junk', 'Id="rId78"');
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  assert(!files(result)['word/_rels/document.xml.rels'].includes('Junk'), 'junk removed');
});

test('relationship lists: an untouched list is not a finding', async () => {
  const result = await run('sample.docx', pack(docxEntries()));
  eq(result.outcome, 'noProblems');
  assert(!result.findings.some((f) => f.code === 'RELS_ELEMENT_FIXED'), 'no finding');
});

test('root relationships: a damaged type on the relationship to the main part is corrected, not duplicated', async () => {
  const entries = docxEntries().map(([name, content]) => (name === '_rels/.rels' ? [name, content.replace('officeDocument"', 'officikocument"')] : [name, content]));
  assert(entries.find(([name]) => name === '_rels/.rels')[1].includes('officikocument'), 'fixture carries the damage');
  const result = await run('sample.docx', pack(entries));
  eq(result.outcome, 'repaired');
  const rels = files(result)['_rels/.rels'];
  const toMain = rels.match(/<Relationship\b[^>]*Target="word\/document\.xml"[^>]*>/g) || [];
  eq(toMain.length, 1);
  assert(/Type="[^"]*\/officeDocument"/.test(toMain[0]), 'type corrected');
  assert(result.findings.some((f) => f.code === 'ROOT_RELS_FIXED'), 'reported');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('content types: a root that lost its namespace declaration and kept junk text is restored', async () => {
  const entries = docxEntries().map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace(/<Types[^>]*>/, '<Types>="http://schemas.openmlnformats.org/package/2006/content-tpes ">')] : [name, content]));
  assert(entries.find(([name]) => name === '[Content_Types].xml')[1].includes('<Types>="http'), 'fixture carries the damage');
  const result = await run('sample.docx', pack(entries));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  const types = files(result)['[Content_Types].xml'];
  assert(/<Types[^>]*xmlns="http:\/\/schemas\.openxmlformats\.org\/package\/2006\/content-types"/.test(types), 'namespace restored');
  assert(!types.includes('openmlnformats'), 'junk text removed');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('relationship lists: a root without its namespace is restored', async () => {
  const entries = docxEntries().map(([name, content]) => (name === 'word/_rels/document.xml.rels' ? [name, content.replace(/<Relationships[^>]*>/, '<Relationships>')] : [name, content]));
  const result = await run('sample.docx', pack(entries));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  assert(/<Relationships[^>]*xmlns="http:\/\/schemas\.openxmlformats\.org\/package\/2006\/relationships"/.test(files(result)['word/_rels/document.xml.rels']), 'namespace restored');
});

test('relationship lists: a relationship nested inside another one is moved out and kept', async () => {
  const link = (id, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${target}" TargetMode="External"`;
  const entries = docxEntries().map(([name, content]) => (name === 'word/_rels/document.xml.rels' ? [name, content.replace('</Relationships>', `${link('rId70', 'http://a.example/')}>${link('rId71', 'http://b.example/')}/></Relationship></Relationships>`)] : [name, content]));
  const result = await run('sample.docx', pack(entries));
  assert(result.outcome === 'repaired', `outcome ${result.outcome}`);
  const rels = files(result)['word/_rels/document.xml.rels'];
  assert(/Id="rId70"/.test(rels) && /Id="rId71"/.test(rels), 'both relationships kept');
  assert(!/<Relationship\b[^>]*[^/]>\s*<Relationship\b/.test(rels), 'none is nested');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('content types: a damaged second copy of the content types list is removed', async () => {
  const entries = docxEntries();
  const types = entries.find(([name]) => name === '[Content_Types].xml')[1];
  entries.push(['[Content_Types]>xml', types]);
  const result = await run('sample.docx', pack(entries));
  assert(result.outcome === 'repaired', `outcome ${result.outcome}`);
  assert(!Object.keys(files(result)).includes('[Content_Types]>xml'), 'copy gone');
  assert(result.findings.some((f) => f.code === 'CT_COPY_REMOVED'), 'reported');
  const second = await run('sample.docx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('part names: a part whose name holds a query mark or a replacement character is dropped', async () => {
  const entries = docxEntries();
  entries.push(['word/_rels/doc?.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>']);
  entries.push(['word/media/\ufffdimage.png', 'x']);
  const result = await run('sample.docx', pack(entries));
  assert(result.outcome === 'partial' || result.outcome === 'repaired', `outcome ${result.outcome}`);
  assert(!Object.keys(files(result)).some((n) => n.includes('?') || n.includes('\ufffd')), 'both gone');
  eq(result.findings.filter((f) => f.code === 'ZIP_PATH_DROPPED').length, 2);
});

test('part names: a part with a space or an accented letter in its name is left alone', async () => {
  const entries = docxEntries();
  entries.push(['word/media/Cortázar and son.png', 'x']);
  const result = await run('sample.docx', pack(entries));
  assert(!result.findings.some((f) => f.code === 'ZIP_PATH_DROPPED'), 'kept');
});

test('part names: a damaged-name copy of a referenced part is removed, a numbered neighbour is not', async () => {
  const entries = docxEntries();
  const copy = entries.find(([name]) => name === 'word/document.xml');
  entries.push(['word/docXment.xml', copy[1]]);
  entries.push(['word/numbering2.xml', '<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>']);
  entries.push(['word/numbering1.xml', '<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>']);
  const result = await run('sample.docx', pack(entries));
  const names = Object.keys(files(result));
  assert(!names.includes('word/docXment.xml'), 'copy removed');
  assert(result.findings.some((f) => f.code === 'PART_COPY_REMOVED'), 'reported');
  assert(names.filter((n) => /word\/numbering\d\.xml$|seam-recovered/.test(n)).length >= 2, 'numbered neighbours kept, not mistaken for copies');
});
