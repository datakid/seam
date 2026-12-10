import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { parseTree, serializeTree, documentElement } from '../js/core/xml-repair.js';
import { fitPackageRootAttrs, fitRelationshipAttrs, fitRelationshipTypes, fitRelationshipIds, fitContentTypeEntries } from '../js/core/opc-fit.js';
import { fitRoot } from '../js/core/root-fit.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { docxEntries } from './fixtures.js';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const resolve = (target) => `word/${target}`;

function rootOf(text) {
  return documentElement(parseTree(text));
}

test('package roots keep namespace declarations and lose other attributes', () => {
  const root = rootOf(`<Types xmlns="${CT}" xmlns:x="urn:x" ns="1" encoding="UTF-8"/>`);
  assert.equal(fitPackageRootAttrs(root), 2);
  assert.deepEqual(root.attrs.map(([name]) => name), ['xmlns', 'xmlns:x']);
});

test('relationship attributes: a damaged name is restored, an unknown one dropped, a present one never replaced', () => {
  const root = rootOf(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Typs="${REL}styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}image" Target="a.png" Extra="1"/><Relationship Id="rId3" fype="x" Type="${REL}image" Target="b.png"/></Relationships>`);
  assert.equal(fitRelationshipAttrs(root), 3);
  const [first, second, third] = root.children;
  assert.deepEqual(first.attrs.map(([name]) => name).sort(), ['Id', 'Target', 'Type']);
  assert.equal(first.attrs.find(([name]) => name === 'Type')[1], `${REL}styles`);
  assert.deepEqual(second.attrs.map(([name]) => name).sort(), ['Id', 'Target', 'Type']);
  assert.deepEqual(third.attrs.map(([name]) => name).sort(), ['Id', 'Target', 'Type']);
  assert.equal(third.attrs.find(([name]) => name === 'Type')[1], `${REL}image`);
});

test('relationship types: a near miss snaps to the known type, a missing one comes from the target, a vendor type stays', () => {
  const root = rootOf(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}stylez" Target="styles.xml"/><Relationship Id="rId2" Target="media/image1.png"/><Relationship Id="rId3" Type="http://example.com/custom/kind" Target="x.bin"/><Relationship Id="rId4" Type="${REL}hyperlink" Target="https://example.org/" TargetMode="External"/></Relationships>`);
  assert.equal(fitRelationshipTypes(root, resolve), 2);
  const types = root.children.map((node) => node.attrs.find(([name]) => name === 'Type')?.[1]);
  assert.equal(types[0], `${REL}styles`);
  assert.equal(types[1], `${REL}image`);
  assert.equal(types[2], 'http://example.com/custom/kind');
  assert.equal(types[3], `${REL}hyperlink`);
});

test('relationship ids: the invalid characters go and a missing rId prefix comes back, without a clash', () => {
  const root = rootOf(`<Relationships xmlns="${PKG}"><Relationship Id="3&quot;" Type="${REL}image" Target="a.png"/><Relationship Id="rId1" Type="${REL}image" Target="b.png"/><Relationship Id="1&quot;" Type="${REL}image" Target="c.png"/></Relationships>`);
  assert.equal(fitRelationshipIds(root), 1);
  assert.deepEqual(root.children.map((node) => node.attrs.find(([name]) => name === 'Id')[1]), ['rId3', 'rId1', '1&quot;']);
});

test('content types: the relationships type is restored, children of entries go, a vendor type stays', () => {
  const root = rootOf(`<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlfoomats-package.relationships+xml"/><Default Extension="xml" ContentType="applicatian/xml">junk<b/></Default><Default Extension="bin" ContentType="application/vnd.example.private+bin"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.stylez+xml"/></Types>`);
  assert.equal(fitContentTypeEntries(root), 4);
  const types = root.children.map((node) => node.attrs.find(([name]) => name === 'ContentType')[1]);
  assert.equal(types[0], 'application/vnd.openxmlformats-package.relationships+xml');
  assert.equal(types[1], 'application/xml');
  assert.equal(root.children[1].children.length, 0);
  assert.equal(types[2], 'application/vnd.example.private+bin');
  assert.equal(types[3], 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml');
});

test('part roots: a damaged name or namespace is restored, a legitimate sibling root and a strict namespace are not touched', () => {
  const expected = { name: 'styleSheet', ns: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main' };
  const renamed = rootOf(`<styoeSheet xmlns="${expected.ns}"/>`);
  assert.equal(fitRoot(renamed, expected), 1);
  assert.equal(renamed.name, 'styleSheet');
  const missing = rootOf('<styleSheet/>');
  assert.equal(fitRoot(missing, expected), 1);
  assert.equal(missing.attrs.find(([name]) => name === 'xmlns')[1], expected.ns);
  const damagedNs = rootOf('<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/maim"/>');
  assert.equal(fitRoot(damagedNs, expected), 1);
  assert.equal(damagedNs.attrs[0][1], expected.ns);
  const sibling = rootOf(`<chartsheet xmlns="${expected.ns}"/>`);
  assert.equal(fitRoot(sibling, { name: 'worksheet', ns: expected.ns }), 0);
  const strict = rootOf('<styleSheet xmlns="http://purl.oclc.org/ooxml/spreadsheetml/main"/>');
  assert.equal(fitRoot(strict, expected), 0);
  const child = rootOf(`<si xmlns="${expected.ns}"/>`);
  assert.equal(fitRoot(child, { name: 'sst', ns: expected.ns }), 0);
});

test('part roots of an intact part: only a namespace a character or two off is restored', () => {
  const expected = { name: 'styleSheet', ns: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main' };
  const near = rootOf('<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/maim"/>');
  assert.equal(fitRoot(near, expected, true), 1);
  assert.equal(near.attrs[0][1], expected.ns);
  const far = rootOf('<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/other"/>');
  assert.equal(fitRoot(far, expected, true), 0);
  const renamed = rootOf(`<styoeSheet xmlns="${expected.ns}"/>`);
  assert.equal(fitRoot(renamed, expected, true), 0);
  const missing = rootOf('<styleSheet/>');
  assert.equal(fitRoot(missing, expected, true), 1);
  const strict = rootOf('<styleSheet xmlns="http://purl.oclc.org/ooxml/spreadsheetml/main"/>');
  assert.equal(fitRoot(strict, expected, true), 0);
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

async function run(bytes) {
  const copy = bytes.slice();
  return runPipeline({ name: 'sample.docx', size: copy.length, buffer: copy.buffer }, nodeEnv);
}

function partsOf(result) {
  const bytes = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
}

const codes = (result) => result.findings.map((entry) => entry.code);

test('a package whose relationships part lost bytes keeps its links: the damaged name and type come back', async () => {
  let zip = storedZip(docxEntries());
  zip = flipStored(zip, 'word/_rels/document.xml.rels', 'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"', 'fype="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"');
  zip = flipStored(zip, 'word/_rels/document.xml.rels', 'relationships/image"', 'relationships/imagf"');
  const first = await run(zip);
  assert.ok(codes(first).includes('RELS_VALUES_FIXED'), JSON.stringify(codes(first)));
  const rels = partsOf(first)['word/_rels/document.xml.rels'];
  assert.match(rels, new RegExp(`Type="${REL}styles" Target="styles.xml"`));
  assert.match(rels, new RegExp(`Type="${REL}image" Target="media/image1.png"`));
  assert.ok(!/fype=/.test(rels));
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('a damaged content type of the relationships extension is restored and the part stays typed', async () => {
  let zip = storedZip(docxEntries());
  zip = flipStored(zip, '[Content_Types].xml', 'application/vnd.openxmlformats-package.relationships+xml', 'application/vnd.openxmlformats-package.relationshxps+xml');
  const first = await run(zip);
  assert.ok(codes(first).includes('CT_VALUES_FIXED'), JSON.stringify(codes(first)));
  assert.match(partsOf(first)['[Content_Types].xml'], /Extension="rels" ContentType="application\/vnd\.openxmlformats-package\.relationships\+xml"/);
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('a damaged first tag of a typed part is restored', async () => {
  let zip = storedZip(docxEntries());
  zip = flipStored(zip, 'word/styles.xml', '<w:styles ', '<w:stylez ');
  zip = flipStored(zip, 'word/styles.xml', 'wordprocessingml/2006/main', 'wordprocessingml/2006/mbin');
  const first = await run(zip);
  assert.ok(codes(first).includes('ROOT_FIXED'), JSON.stringify(codes(first)));
  assert.match(partsOf(first)['word/styles.xml'], new RegExp(`<w:styles xmlns:w="${W}"`));
  const second = await run(new Uint8Array(first.output.bytes));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(codes(second)));
});

test('a healthy package with a vendor content type and a vendor relationship type is left alone', async () => {
  const entries = docxEntries().map(([name, content]) => {
    if (name === '[Content_Types].xml') return [name, content.replace('<Default Extension="png"', '<Default Extension="bin" ContentType="application/vnd.example.private+bin"/><Default Extension="png"')];
    if (name === 'word/_rels/document.xml.rels') return [name, content.replace('</Relationships>', '<Relationship Id="rId9" Type="http://example.com/custom/kind" Target="https://example.org/x" TargetMode="External"/></Relationships>')];
    return [name, content];
  });
  const result = await run(storedZip(entries));
  assert.equal(result.outcome, 'noProblems', JSON.stringify(codes(result)));
});

test('the same value damage in a part whose data is intact is not touched', async () => {
  const entries = docxEntries().map(([name, content]) => (name === 'word/_rels/document.xml.rels' ? [name, content.replace('Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"', 'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/imagf"')] : [name, content]));
  const result = await run(storedZip(entries));
  assert.ok(!codes(result).includes('RELS_VALUES_FIXED'), JSON.stringify(codes(result)));
});

test('a main part whose root namespace is a character off is repaired and reported, not called clean', async () => {
  const entries = docxEntries().map(([name, content]) => (name === 'word/document.xml' ? [name, content.replace(`xmlns:w="${W}"`, `xmlns:w="${W.replace('main', 'maim')}"`)] : [name, content]));
  assert.ok(entries.find(([name, content]) => name === 'word/document.xml' && content.includes('2006/maim')));
  const result = await run(storedZip(entries));
  assert.notEqual(result.outcome, 'noProblems', JSON.stringify(codes(result)));
  assert.ok(codes(result).includes('ROOT_FIXED'), JSON.stringify(codes(result)));
  assert.match(partsOf(result)['word/document.xml'], new RegExp(`xmlns:w="${W}"`));
});
