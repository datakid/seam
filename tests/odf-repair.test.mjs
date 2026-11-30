import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { identify } from '../js/core/identify.js';
import { odfIdentity } from '../js/core/odf/identify.js';
import { verifyOdf } from '../js/core/odf/repair.js';
import { auditZip } from '../js/core/odf/zip-audit.js';
import { salvageOdf, paragraphsOf, sheetsOf, readable } from '../js/core/odf/salvage.js';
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
  assert.deepEqual(codes(result), ['ODF_LISTED_MISSING', 'REF_DANGLING']);
  assert.match(result.findings[0].text, /Pictures\/image1\.png/);
  await assertVerified(result);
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
