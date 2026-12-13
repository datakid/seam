import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { identify } from '../js/core/identify.js';
import { odfIdentity } from '../js/core/odf/identify.js';
import { verifyOdf } from '../js/core/odf/repair.js';
import { auditZip } from '../js/core/odf/zip-audit.js';
import { crc32 } from '../js/core/crc32.js';
import { salvageOdf, paragraphsOf, sheetsOf, readable, masterParagraphsOf } from '../js/core/odf/salvage.js';
import { checkManifest, readManifest } from '../js/core/odf/manifest.js';
import { buildOdf, odfEntries, packOdf, manifestXml, contentXml, MIME, inputFor } from './support/reach/odf-build.mjs';
import { nodeEnv } from './support/reach/node-env.mjs';
import { damage, KINDS } from '../tools/damage.mjs';

const run = (bytes, name = 'test.odt', extra = {}) => runPipeline(inputFor(bytes, name, extra), nodeEnv);
const codes = (result) => result.findings.map((f) => f.code);
const without = (entries, name) => entries.filter(([n]) => n !== name);
const replace = (entries, name, fn) => entries.map(([n, c]) => (n === name ? [n, fn(c)] : [n, c]));

async function assertVerified(result) {
  assert.ok(result.output, 'output expected');
  const verdict = await verifyOdf(result.output.bytes, nodeEnv);
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
  const first = unzipSync(result.output.bytes);
  assert.equal(Object.keys(first)[0], 'mimetype');
  return first;
}

for (const [kind, name, chip] of [['text', 'a.odt', 'ODT'], ['spreadsheet', 'a.ods', 'ODS'], ['presentation', 'a.odp', 'ODP'], ['graphics', 'a.odg', 'ODG']]) {
  test(`odf: a healthy ${kind} file is left alone`, async () => {
    const bytes = buildOdf(kind, { picture: kind !== 'spreadsheet' });
    assert.equal(identify(bytes).kind, 'ODF');
    const result = await run(bytes, name);
    assert.equal(result.outcome, 'noProblems');
    assert.equal(result.output, null);
    assert.equal(result.detected.chip, chip);
    assert.deepEqual(codes(result), []);
  });
}

test('odf: other ZIP files are not taken for ODF', () => {
  const docx = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') });
  assert.equal(odfIdentity(docx), null);
  const archive = zipSync({ 'a.odt': [buildOdf('text'), { level: 0 }], 'b.odt': [buildOdf('text'), { level: 0 }] });
  assert.equal(odfIdentity(archive), null);
  const pdf = new Uint8Array([...strToU8('%PDF-1.7\n'), ...buildOdf('text')]);
  assert.equal(odfIdentity(pdf), null);
  assert.equal(odfIdentity(strToU8('plain text that mentions application/vnd.oasis.opendocument.text')), null);
});

test('odf: a chart or formula document is reported as not supported', async () => {
  const bytes = packOdf([['mimetype', 'application/vnd.oasis.opendocument.chart'], ['content.xml', contentXml('text')], ['META-INF/manifest.xml', manifestXml('application/vnd.oasis.opendocument.chart', [['content.xml', 'text/xml']])]]);
  const result = await run(bytes, 'a.odc');
  assert.equal(result.outcome, 'notSupported');
  assert.equal(result.output, null);
});

test('odf: an encrypted file is reported as password-protected and not touched', async () => {
  const extra = '\n <manifest:file-entry manifest:full-path="secret.xml" manifest:media-type="text/xml"><manifest:encryption-data manifest:checksum-type="SHA1/1K" manifest:checksum="x"/></manifest:file-entry>';
  const bytes = buildOdf('text', { manifestExtra: extra });
  const result = await run(bytes);
  assert.equal(result.outcome, 'notSupported');
  assert.match(result.sentence, /password-protected/);
  assert.equal(result.output, null);
});

test('odf: producer quirks that LibreOffice accepts are not false alarms', async () => {
  const doctype = (text) => text.replace('<manifest:manifest', '<!DOCTYPE manifest:manifest PUBLIC "-//OpenOffice.org//DTD Manifest 1.0//EN" "Manifest.dtd">\n<manifest:manifest');
  const quirky = [
    ['manifest with a DOCTYPE', replace(odfEntries('text'), 'META-INF/manifest.xml', doctype), {}],
    ['empty accelerator file', odfEntries('text', { extra: [['Configurations2/accelerator/current.xml', '']] }), {}],
    ['missing listed thumbnail', odfEntries('text', { manifestExtra: '\n <manifest:file-entry manifest:full-path="Thumbnails/thumbnail.png" manifest:media-type="image/png"/>' }), {}],
    ['compressed mimetype', odfEntries('text'), { compressMimetype: true }],
    ['no mimetype', without(odfEntries('text'), 'mimetype'), {}],
    ['manifest lists itself and mimetype', odfEntries('text', { manifestExtra: '\n <manifest:file-entry manifest:full-path="mimetype" manifest:media-type=""/>\n <manifest:file-entry manifest:full-path="META-INF/manifest.xml" manifest:media-type="text/xml"/>' }), {}]
  ];
  for (const [label, entries, opts] of quirky) {
    const result = await run(packOdf(entries, opts));
    assert.equal(result.outcome, 'noProblems', label);
    assert.equal(result.output, null, label);
  }
});

test('odf: a missing manifest is rebuilt', async () => {
  const result = await run(packOdf(without(odfEntries('text', { picture: true }), 'META-INF/manifest.xml')));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['ODF_MANIFEST_REBUILT']);
  const files = await assertVerified(result);
  const manifest = readManifest(strFromU8(files['META-INF/manifest.xml']));
  assert.deepEqual(manifest.entries.map((e) => e.path).sort(), ['/', 'Pictures/image1.png', 'content.xml', 'meta.xml', 'styles.xml']);
  assert.equal(manifest.entries.find((e) => e.path === 'Pictures/image1.png').mediaType, 'image/png');
});

test('odf: an unlisted file gets a manifest entry and the original entries keep their attributes', async () => {
  const entries = [...odfEntries('text'), ['extra.xml', '<?xml version="1.0"?><a/>']];
  const result = await run(packOdf(entries));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['ODF_MANIFEST_ENTRY_ADDED']);
  const files = await assertVerified(result);
  const text = strFromU8(files['META-INF/manifest.xml']);
  assert.match(text, /manifest:full-path="\/" manifest:version="1.2"/);
  assert.match(text, /full-path="extra.xml"/);
});

test('odf: a listed picture that is gone is reported as lost', async () => {
  const result = await run(packOdf(without(odfEntries('text', { picture: true }), 'Pictures/image1.png')));
  assert.equal(result.outcome, 'partial');
  assert.deepEqual(codes(result), ['ODF_LISTED_MISSING', 'ODF_IMAGE_DROPPED']);
  assert.match(result.findings[0].text, /Pictures\/image1\.png/);
  const files = await assertVerified(result);
  const content = strFromU8(files['content.xml']);
  assert.doesNotMatch(content, /image1\.png|draw:frame/);
  assert.match(content, /First paragraph of the test document/);
});

test('odf: a missing picture next to other frame content leaves the frame', async () => {
  const entries = replace(without(odfEntries('presentation', { picture: true }), 'Pictures/image1.png'), 'content.xml', (c) => c.replace('<draw:text-box>', '<draw:text-box>').replace(/<draw:frame draw:name="Image1"[^>]*>/, '<draw:frame draw:name="Image1" svg:width="2cm" svg:height="2cm"><draw:text-box><text:p>Caption</text:p></draw:text-box>'));
  const result = await run(packOdf(entries));
  assert.deepEqual(codes(result), ['ODF_LISTED_MISSING', 'ODF_IMAGE_DROPPED']);
  const content = strFromU8((await assertVerified(result))['content.xml']);
  assert.match(content, /<draw:frame draw:name="Image1"[^>]*><draw:text-box><text:p>Caption<\/text:p><\/draw:text-box><\/draw:frame>/);
  assert.doesNotMatch(content, /image1\.png/);
});

test('odf: a picture stored inside the content is not a missing file', async () => {
  const entries = replace(odfEntries('text'), 'content.xml', (c) => c.replace('</office:text>', '<text:p><draw:frame><draw:image xlink:href="Pictures/gone.png"><office:binary-data>AAAA</office:binary-data></draw:image></draw:frame></text:p></office:text>') + '\u0001');
  const result = await run(packOdf(entries));
  assert.ok(!codes(result).includes('ODF_IMAGE_DROPPED'));
});

const damagedPart = (name, edit) => packOdf(replace(odfEntries('text'), name, (c) => `${edit(c)}\u0001`));

test('odf: a damaged namespace name in a damaged part is restored', async () => {
  const result = await run(damagedPart('content.xml', (c) => c.replace(/urn:oasis:names:tc:opendocument:xmlns:office:1\.0/, 'urndoasis:names:tc:opendocument:xmlns:office:1.0').replace(/urn:oasis:names:tc:opendocument:xmlns:text:1\.0/, 'urn:oasis:npees:tc:opendocument:xmlns:text:1.0')));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['XML_CHARS_REMOVED', 'ODF_NAMESPACE_FIXED']);
  const content = strFromU8((await assertVerified(result))['content.xml']);
  assert.match(content, /xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1\.0"/);
  assert.match(content, /xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1\.0"/);
});

test('odf: a name that matches two known names equally is not guessed', async () => {
  const result = await run(damagedPart('content.xml', (c) => c.replace(/urn:oasis:names:tc:opendocument:xmlns:text:1\.0/, 'urn:oasis:names:tc:opendocument:xmlns:tabt:1.0')));
  assert.ok(!codes(result).includes('ODF_NAMESPACE_FIXED'));
  const content = strFromU8((await assertVerified(result))['content.xml']);
  assert.match(content, /xmlns:tabt:1\.0/);
});

test('odf: a damaged part whose root or top-level names are not OpenDocument is dropped', async () => {
  for (const edit of [(c) => c.replace(/office:document-styles/g, 'office:document-stymes'), (c) => c.replace(/office:styles/g, 'office:stymes')]) {
    const result = await run(damagedPart('styles.xml', edit));
    assert.equal(result.outcome, 'partial');
    assert.deepEqual(codes(result), ['XML_UNRECOVERABLE', 'XML_CHARS_REMOVED', 'ODF_LISTED_MISSING']);
    const files = await assertVerified(result);
    assert.equal(files['styles.xml'], undefined);
    assert.match(strFromU8(files['content.xml']), /First paragraph/);
  }
});

test('odf: a content part with damaged names is salvaged, not kept', async () => {
  const result = await run(damagedPart('content.xml', (c) => c.replace(/office:body/g, 'office:bodx')));
  assert.equal(result.outcome, 'salvaged');
  assert.ok(codes(result).includes('ODF_NO_CONTENT'));
});

test('odf: an intact part is never judged on its names', async () => {
  const result = await run(packOdf(replace(odfEntries('text'), 'styles.xml', (c) => c.replace(/office:styles/g, 'office:stymes'))));
  assert.equal(result.outcome, 'noProblems');
});

test('odf: a wrong mimetype and a wrong root type follow the content', async () => {
  const wrongRoot = await run(buildOdf('text', { manifest: manifestXml(MIME.presentation, [['content.xml', 'text/xml'], ['styles.xml', 'text/xml'], ['meta.xml', 'text/xml']]) }));
  assert.deepEqual(codes(wrongRoot), ['ODF_MANIFEST_ROOT_FIXED']);
  const wrong = replace(odfEntries('text'), 'mimetype', () => MIME.spreadsheet);
  const result = await run(packOdf(wrong));
  assert.equal(result.outcome, 'repaired');
  assert.ok(codes(result).includes('ODF_MIMETYPE_FIXED'));
  assert.equal(result.detected.chip, 'ODT');
  const files = await assertVerified(result);
  assert.equal(strFromU8(files.mimetype), MIME.text);
});

test('odf: soft mimetype problems are fixed when the file is rewritten anyway', async () => {
  const entries = [...without(odfEntries('text'), 'mimetype'), ['mimetype', MIME.text], ['extra.xml', '<x/>']];
  const result = await run(packOdf(entries));
  assert.ok(codes(result).includes('ODF_MIMETYPE_FIXED'));
  const files = await assertVerified(result);
  assert.equal(strFromU8(files.mimetype), MIME.text);
});

test('odf: broken XML in content is repaired with the shared tolerant layer', async () => {
  const result = await run(packOdf(replace(odfEntries('text'), 'content.xml', (c) => c.replace('</office:text>', ''))));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['XML_REPAIRED']);
  const files = await assertVerified(result);
  assert.deepEqual(paragraphsOf(strFromU8(files['content.xml'])), ['First paragraph of the test document.', 'Second paragraph with more words in it.']);
});

test('odf: an unrecoverable manifest is rebuilt without counting as a loss', async () => {
  const result = await run(packOdf(replace(odfEntries('text'), 'META-INF/manifest.xml', () => '\u0000\u0001garbage')));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['ODF_MANIFEST_REBUILT']);
  await assertVerified(result);
});

test('odf: missing content falls back to the text it can find, or fails', async () => {
  const noContent = await run(packOdf(without(odfEntries('text'), 'content.xml')));
  assert.equal(noContent.outcome, 'failed');
  assert.ok(codes(noContent).includes('ODF_NO_CONTENT'));
  const sheets = sheetsOf(contentXml('spreadsheet'));
  assert.deepEqual(sheets[0].rows, [['Name', 'Value'], ['alpha', '1'], ['beta', '2']]);
  for (const family of ['text', 'spreadsheet']) {
    const salvaged = salvageOdf([contentXml(family)], family);
    assert.equal((await verifyOdf(salvaged.bytes, nodeEnv)).ok, true, family);
  }
});

test('odf: a signature survives a container-only rewrite and is dropped when content changes', async () => {
  const sig = ['META-INF/documentsignatures.xml', '<?xml version="1.0"?><document-signatures xmlns="urn:oasis:names:tc:opendocument:xmlns:digitalsignature:1.0"/>'];
  const prefixed = new Uint8Array([...strToU8('<html>junk</html>'), ...packOdf([...odfEntries('text'), sig])]);
  const kept = await run(prefixed);
  assert.equal(kept.outcome, 'repaired');
  assert.ok(!codes(kept).includes('ODF_SIGNATURE_REMOVED'));
  assert.ok((await assertVerified(kept))['META-INF/documentsignatures.xml']);
  const changed = await run(packOdf(replace([...odfEntries('text'), sig], 'content.xml', (c) => c.replace('</office:text>', ''))));
  assert.ok(codes(changed).includes('ODF_SIGNATURE_REMOVED'));
  assert.equal((await assertVerified(changed))['META-INF/documentsignatures.xml'], undefined);
});

function rename(bytes, from, to) {
  const out = bytes.slice();
  const a = strToU8(from);
  const b = strToU8(to);
  for (let i = 0; i + a.length <= out.length; i++) {
    if (a.every((x, k) => out[i + k] === x)) out.set(b, i);
  }
  return out;
}

test('odf: ZIP irregularities that stop LibreOffice are found and rewritten', async () => {
  const healthy = buildOdf('text');
  assert.deepEqual(auditZip(healthy), []);
  const duplicate = rename(packOdf([...odfEntries('text'), ['meta.xmm', '<x/>']]), 'meta.xmm', 'meta.xml');
  assert.deepEqual(auditZip(duplicate), ['duplicate']);
  const slash = rename(packOdf([...odfEntries('text'), ['/extra.xm', '<x/>']]), '/extra.xm', '/extra.xm');
  assert.deepEqual(auditZip(slash), ['name']);
  const glued = new Uint8Array([...healthy, ...healthy]);
  assert.ok(auditZip(glued).length > 0);
  const result = await run(duplicate);
  assert.ok(codes(result).includes('ODF_ZIP_IRREGULAR'));
  await assertVerified(result);
});

test('odf: an added copy fills parts the first copy lost', async () => {
  const bytes = buildOdf('text', { picture: true, paragraphs: Array.from({ length: 300 }, (_, i) => `Paragraph number ${i} with some words.`) });
  const cut = bytes.slice(0, Math.floor(bytes.length * 0.45));
  const alone = await run(cut);
  const helped = await run(cut, 'test.odt', { copies: [{ name: 'copy.odt', buffer: bytes.slice().buffer }] });
  assert.notEqual(alone.outcome, 'noProblems');
  assert.ok(codes(helped).includes('MULTI_PART_FROM'));
  await assertVerified(helped);
});

test('odf: every damage kind and many seeds give a verified output or an honest failure, never a throw', async () => {
  const sources = [buildOdf('text', { picture: true }), buildOdf('spreadsheet'), buildOdf('presentation', { picture: true })];
  const other = buildOdf('graphics');
  const outcomes = new Set(['noProblems', 'repaired', 'partial', 'salvaged', 'failed', 'notSupported']);
  for (const [i, source] of sources.entries()) {
    for (const kind of KINDS) {
      for (let seed = 1; seed <= 4; seed++) {
        const damaged = damage(source, kind, seed * 7919 + i, kind === 'concat' ? { other } : null).bytes;
        const result = await run(damaged, ['a.odt', 'a.ods', 'a.odp'][i]);
        assert.ok(outcomes.has(result.outcome), `${kind}/${seed}: ${result.outcome}`);
        if (result.output) {
          const verdict = await verifyOdf(result.output.bytes, nodeEnv);
          assert.equal(verdict.ok, true, `${kind}/${seed}: ${JSON.stringify(verdict)}`);
        }
      }
    }
  }
});

test('odf: checkManifest keeps entries for directories and fills sub-document types', () => {
  const manifest = readManifest(manifestXml(MIME.text, [['content.xml', 'text/xml'], ['Object 1/', ''], ['Object 1/content.xml', 'text/xml']]));
  const checked = checkManifest(manifest, ['content.xml', 'Object 1/content.xml'], MIME.text, new Map([['Object 1/', 'application/vnd.oasis.opendocument.chart']]));
  assert.equal(checked.changed, false);
  const rebuilt = checkManifest(null, ['content.xml', 'Object 1/content.xml'], MIME.text, new Map([['Object 1/', 'application/vnd.oasis.opendocument.chart']]));
  assert.ok(rebuilt.text.includes('full-path="Object 1/" manifest:media-type="application/vnd.oasis.opendocument.chart"'));
});

test('odf: deep nesting does not overflow the salvage walks', () => {
  const depth = 200000;
  const xml = `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"><office:body><office:spreadsheet><table:table table:name="S">${'<table:table-row-group>'.repeat(depth)}<table:table-row><table:table-cell><text:p>deep cell</text:p></table:table-cell></table:table-row>${'</table:table-row-group>'.repeat(depth)}</table:table>${'<text:span>'.repeat(depth)}<text:p>deep line</text:p>${'</text:span>'.repeat(depth)}</office:spreadsheet></office:body></office:document-content>`;
  assert.deepEqual(sheetsOf(xml).map((s) => s.rows), [[['deep cell']]]);
  assert.deepEqual(paragraphsOf(xml), ['deep cell', 'deep line']);
});

test('odf: content cut before the document body is reported as missing content', async () => {
  const entries = odfEntries('text');
  const content = entries.find(([n]) => n === 'content.xml')[1];
  const cut = content.slice(0, content.indexOf('<office:body>'));
  const whole = packOdf(replace(entries, 'content.xml', () => cut));
  const result = await run(whole);
  assert.ok(codes(result).includes('ODF_NO_CONTENT'), JSON.stringify(codes(result)));
  assert.ok(!codes(result).includes('VERIFY_FAILED'));
  assert.notEqual(result.outcome, 'repaired');
});

test('odf: a private-use character in intact text is not taken for a hole', async () => {
  const bytes = buildOdf('text', { paragraphs: ['Symbol  and  in a healthy file.'] });
  const result = await run(bytes);
  assert.equal(result.outcome, 'noProblems');
  assert.deepEqual(codes(result), []);
});

test('odf: salvage drops garbled tokens and splits very long paragraphs', () => {
  assert.deepEqual(readable('Clean text <b> stays as it is'), ['Clean text <b> stays as it is']);
  assert.deepEqual(readable('Good words �bad text:p&gt; more good="x" words'), ['Good words more words']);
  assert.deepEqual(readable('�� <x>'), []);
  const long = readable(Array.from({ length: 5000 }, (_, i) => `w${i}`).join(' '));
  assert.ok(long.length > 2);
  assert.ok(long.every((p) => p.length <= 8000));
  assert.equal(long.join(' ').split(' ').length, 5000);
});

const stylesWith = (masters) => `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:version="1.2"><office:master-styles><style:master-page style:name="Default">${masters}</style:master-page></office:master-styles></office:document-styles>`;

test('odf: header and footer text is kept as text, and what the template puts in them is not', () => {
  const placeholders = stylesWith('<style:header><text:p><text:sheet-name>???</text:sheet-name></text:p></style:header><style:footer><text:p>Page <text:page-number>1</text:page-number></text:p><text:p>(<text:page-count>2</text:page-count>)</text:p></style:footer>');
  assert.deepEqual(masterParagraphsOf(placeholders, 'spreadsheet'), []);
  assert.deepEqual(masterParagraphsOf(placeholders, 'text'), []);
  const real = stylesWith('<style:header><text:p>Quarterly figures for the board</text:p></style:header><style:footer><text:p>Page <text:page-number>3</text:page-number> of the report</text:p></style:footer>');
  assert.deepEqual(masterParagraphsOf(real, 'text'), ['Quarterly figures for the board', 'Page of the report']);
  const slide = stylesWith('<draw:frame presentation:class="title"><draw:text-box><text:p>Click to edit Master title style</text:p></draw:text-box></draw:frame><draw:frame><draw:text-box><text:p><text:page-number>&lt;number&gt;</text:page-number></text:p></draw:text-box></draw:frame>');
  assert.deepEqual(masterParagraphsOf(slide, 'presentation'), []);
  assert.deepEqual(masterParagraphsOf(slide, 'graphics'), []);
});

test('odf: salvage is empty when the body is lost and the styles only hold template text', async () => {
  const placeholders = stylesWith('<style:footer><text:p>Page <text:page-number>1</text:page-number></text:p></style:footer>');
  assert.equal(salvageOdf([], 'text', [placeholders]), null);
  assert.equal(salvageOdf([], 'spreadsheet', [placeholders]), null);
  const withHeader = salvageOdf([], 'text', [stylesWith('<style:header><text:p>Confidential draft for review</text:p></style:header>')]);
  assert.deepEqual(paragraphsOf(strFromU8(unzipSync(withHeader.bytes)['content.xml'])), ['Confidential draft for review']);
  const body = salvageOdf([contentXml('text')], 'text', [placeholders]);
  assert.deepEqual(paragraphsOf(strFromU8(unzipSync(body.bytes)['content.xml'])), ['First paragraph of the test document.', 'Second paragraph with more words in it.']);
  for (const kind of ['text', 'spreadsheet', 'presentation']) {
    const entries = odfEntries(kind);
    const lost = replace(replace(entries, 'content.xml', () => '\u0000\u0001\u0002 not xml at all'), 'styles.xml', () => stylesWith('<style:footer><text:p>Page <text:page-number>1</text:page-number></text:p></style:footer><draw:frame presentation:class="title"><draw:text-box><text:p>Click to edit Master title style</text:p></draw:text-box></draw:frame>'));
    const result = await run(packOdf(lost), `test.${kind === 'text' ? 'odt' : kind === 'spreadsheet' ? 'ods' : 'odp'}`);
    assert.equal(result.outcome, 'failed', kind);
    assert.ok(codes(result).includes('ODF_NO_CONTENT') || codes(result).includes('XML_UNRECOVERABLE'), JSON.stringify(codes(result)));
  }
});

const asVersion = (entries, version) => entries.map(([n, c]) => (typeof c === 'string' && n.endsWith('.xml') && n !== 'META-INF/manifest.xml' ? [n, c.replace('office:version="1.2"', version ? `office:version="${version}"` : '')] : [n, c]));
const manifestOf = (files) => strFromU8(files['META-INF/manifest.xml']);
const rootEntry = (text) => /<manifest:file-entry[^>]*full-path="\/"[^>]*>/.exec(text)[0];
const rootElement = (text) => /<manifest:manifest[^>]*>/.exec(text)[0];

test('odf: a rebuilt manifest carries the version the content declares', async () => {
  const result = await run(packOdf(without(asVersion(odfEntries('text'), '1.3'), 'META-INF/manifest.xml')));
  assert.deepEqual(codes(result), ['ODF_MANIFEST_REBUILT']);
  const text = manifestOf(await assertVerified(result));
  assert.match(rootElement(text), /manifest:version="1.3"/);
  assert.match(rootEntry(text), /manifest:version="1.3"/);
  const old = await run(packOdf(without(asVersion(odfEntries('text'), null), 'META-INF/manifest.xml')));
  assert.deepEqual(codes(old), ['ODF_MANIFEST_REBUILT']);
  assert.doesNotMatch(manifestOf(await assertVerified(old)), /manifest:version=/);
});

test('odf: a manifest version that disagrees with the content is corrected', async () => {
  const result = await run(packOdf(asVersion(odfEntries('text'), '1.3')));
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['ODF_MANIFEST_VERSION_FIXED']);
  assert.match(result.findings[0].text, /1\.2.*1\.3/);
  const text = manifestOf(await assertVerified(result));
  assert.match(rootElement(text), /manifest:version="1.3"/);
  assert.match(rootEntry(text), /manifest:version="1.3"/);
  assert.match(rootEntry(text), /media-type="application\/vnd\.oasis\.opendocument\.text"/);
});

test('odf: manifest versions LibreOffice accepts are left alone', async () => {
  const entryOnly = (m) => m.replace(/(<manifest:manifest[^>]*) manifest:version="1.2"/, '$1').replace('full-path="/" manifest:version="1.2"', 'full-path="/" manifest:version="1.3"');
  const entryWins = (m) => m.replace('full-path="/" manifest:version="1.2"', 'full-path="/" manifest:version="1.3"');
  const none = (m) => m.replace(/ manifest:version="1.2"/g, '');
  for (const edit of [entryOnly, entryWins, none]) {
    const result = await run(packOdf(replace(asVersion(odfEntries('text'), '1.3'), 'META-INF/manifest.xml', edit)));
    assert.equal(result.outcome, 'noProblems', edit.name);
    assert.deepEqual(codes(result), [], edit.name);
  }
});

test('odf: fixing the root type keeps the other attributes of the root entry', async () => {
  const result = await run(buildOdf('text', { manifest: manifestXml(MIME.presentation, [['content.xml', 'text/xml'], ['styles.xml', 'text/xml'], ['meta.xml', 'text/xml']]) }));
  assert.deepEqual(codes(result), ['ODF_MANIFEST_ROOT_FIXED']);
  const entry = rootEntry(manifestOf(await assertVerified(result)));
  assert.match(entry, /manifest:version="1.2"/);
  assert.match(entry, /media-type="application\/vnd\.oasis\.opendocument\.text"/);
});

test('odf: added sub-document entries carry their own version', () => {
  const subdocs = new Map([['Object 1/', 'application/vnd.oasis.opendocument.chart']]);
  const versions = new Map([['/', '1.3'], ['Object 1/', '1.3']]);
  const rebuilt = checkManifest(null, ['content.xml', 'Object 1/content.xml'], MIME.text, subdocs, versions);
  assert.match(rebuilt.text, /full-path="Object 1\/" manifest:media-type="application\/vnd\.oasis\.opendocument\.chart" manifest:version="1.3"/);
  const listed = readManifest(manifestXml(MIME.text, [['content.xml', 'text/xml'], ['Object 1/content.xml', 'text/xml']]).replace(/1\.2/g, '1.3'));
  const added = checkManifest(listed, ['content.xml', 'Object 1/content.xml'], MIME.text, subdocs, versions);
  assert.deepEqual(added.findings.map(([code]) => code), ['ODF_MANIFEST_ENTRY_ADDED']);
  assert.match(added.text, /full-path="Object 1\/"[^>]*manifest:version="1.3"/);
});

function withDescriptors(entries, edit = () => {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const [name, content] of entries) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const fields = { version: 20, flags: name === 'mimetype' ? 0 : 0x808, crc, csize: data.length, usize: data.length, localCrc: 0, localCsize: 0, localUsize: 0 };
    if (name === 'mimetype') Object.assign(fields, { localCrc: crc, localCsize: data.length, localUsize: data.length });
    edit(name, fields);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, fields.version, true);
    local.setUint16(6, fields.flags & 0xffff, true);
    local.setUint32(14, fields.localCrc, true);
    local.setUint32(18, fields.localCsize, true);
    local.setUint32(22, fields.localUsize, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    let size = 30 + nameBytes.length + data.length;
    if (fields.flags & 8) {
      const dd = new DataView(new ArrayBuffer(16));
      dd.setUint32(0, 0x08074b50, true);
      dd.setUint32(4, crc, true);
      dd.setUint32(8, data.length, true);
      dd.setUint32(12, data.length, true);
      parts.push(new Uint8Array(dd.buffer));
      size += 16;
    }
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, (fields.centralFlags ?? fields.flags) & 0xffff, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);
    offset += size;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(eocd.buffer)];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of all) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

test('odf: local headers LibreOffice would refuse next to a data descriptor are found', async () => {
  const entries = odfEntries('text');
  assert.deepEqual(auditZip(withDescriptors(entries)), []);
  assert.deepEqual(auditZip(withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { localCrc: f.crc, localCsize: f.csize, localUsize: f.usize }))), []);
  const wrongSize = withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { localCsize: f.csize + 0x40000 }));
  assert.deepEqual(auditZip(wrongSize), ['header']);
  assert.deepEqual(auditZip(withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { localCrc: f.crc ^ 1 }))), ['header']);
  assert.deepEqual(auditZip(withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { centralFlags: f.flags | 0x1000 }))), ['header']);
  assert.deepEqual(auditZip(withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { centralFlags: f.flags | 0x0004 }))), []);
  assert.deepEqual(auditZip(withDescriptors(entries, (name, f) => name === 'meta.xml' && Object.assign(f, { version: 52 }))), ['header']);
  const result = await run(wrongSize);
  assert.equal(result.outcome, 'repaired');
  assert.deepEqual(codes(result), ['ODF_ZIP_IRREGULAR']);
  await assertVerified(result);
});

test('odf: a damaged namespace name in the manifest is restored', async () => {
  const result = await run(damagedPart('META-INF/manifest.xml', (c) => c.replace('urn:oasis:names:tc:opendocument:xmlns:manifest:1.0', 'urn:oasis:names:tc:opendocument:xmlns:manifext:1.0')));
  assert.ok(codes(result).includes('ODF_NAMESPACE_FIXED'));
  const manifest = strFromU8((await assertVerified(result))['META-INF/manifest.xml']);
  assert.match(manifest, /xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1\.0"/);
});

test('odf: the text of an embedded document leaves out its metadata, settings and styles, and keeps text:meta', () => {
  const xml = '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"><office:body><office:text>'
    + '<text:p>Before <draw:frame><draw:object><office:document-content><office:meta><meta:generator>Generator/1.0 Build-2</meta:generator></office:meta><office:styles><style:style>style words</style:style></office:styles><office:body><office:chart>chart words</office:chart></office:body></office:document-content></draw:object></draw:frame> after</text:p>'
    + '<text:p>Marked <text:meta>kept words</text:meta> end</text:p>'
    + '</office:text></office:body></office:document-content>';
  const lines = paragraphsOf(xml);
  assert.equal(lines.length, 2);
  assert.ok(!lines[0].includes('Generator') && !lines[0].includes('style words'));
  assert.ok(lines[0].includes('Before') && lines[0].includes('chart words') && lines[0].includes('after'));
  assert.equal(lines[1], 'Marked kept words end');
});

test('odf package: a content part above the XML size limit says the file was not checked', async () => {
  const result = await runPipeline(inputFor(buildOdf('text'), 'a.odt'), { ...nodeEnv, xmlPartLimit: 200 });
  assert.equal(result.outcome, 'failed');
  assert.match(result.sentence, /was not checked/);
  assert.match(result.sentence, /may be fine/);
  assert.equal(result.output, null);
  const fine = await runPipeline(inputFor(buildOdf('text'), 'a.odt'), nodeEnv);
  assert.equal(fine.outcome, 'noProblems');
});

test('odf package: a styles part above the XML size limit with a content part under it still has no problems', async () => {
  const entries = odfEntries('text');
  const content = entries.find(([name]) => name === 'content.xml')[1];
  const limit = content.length + 50;
  const sized = entries.map(([name, text]) => [name, name === 'styles.xml' ? text.replace('</office:document-styles>', `<!--${'x'.repeat(limit)}--></office:document-styles>`) : text]);
  const result = await runPipeline(inputFor(packOdf(sized), 'a.odt'), { ...nodeEnv, xmlPartLimit: limit });
  assert.equal(result.outcome, 'noProblems');
  assert.ok(result.findings.some((f) => f.code === 'XML_TOO_LARGE_UNCHECKED' && f.part === 'styles.xml'));
});

function withoutDirectory(bytes) {
  for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x01 && bytes[i + 3] === 0x02) return bytes.slice(0, i);
  return bytes;
}

test('odf: a styles part that is gone with the end of the file is reported as lost', async () => {
  const result = await run(withoutDirectory(packOdf(without(odfEntries('text'), 'styles.xml'))));
  assert.equal(result.outcome, 'partial');
  assert.ok(codes(result).includes('ZIP_DIRECTORY_REBUILT'));
  assert.ok(codes(result).includes('ODF_STYLES_MISSING'));
  await assertVerified(result);
});

test('odf: a styles part that the manifest lists and the package lacks is reported as lost', async () => {
  const entries = without(odfEntries('text'), 'styles.xml');
  const result = await run(packOdf(entries));
  assert.equal(result.outcome, 'partial');
  assert.ok(codes(result).includes('ODF_STYLES_MISSING'));
});

test('odf: a rebuilt ZIP directory with the styles part present does not report a loss', async () => {
  const result = await run(withoutDirectory(packOdf(odfEntries('text'))));
  assert.equal(result.outcome, 'repaired');
  assert.ok(!codes(result).includes('ODF_STYLES_MISSING'));
});
