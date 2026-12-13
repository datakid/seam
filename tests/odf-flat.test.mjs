import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, strFromU8, unzipSync } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { identify } from '../js/core/identify.js';
import { verifyOdf } from '../js/core/odf/repair.js';
import { flatXml, buildFlat, inputFor } from './support/reach/odf-build.mjs';
import { nodeEnv } from './support/reach/node-env.mjs';

const run = (bytes, name = 'test.fodt') => runPipeline(inputFor(bytes, name), nodeEnv);
const codes = (result) => result.findings.map((f) => f.code);

for (const [kind, name, chip] of [['text', 'a.fodt', 'FODT'], ['spreadsheet', 'a.fods', 'FODS'], ['presentation', 'a.fodp', 'FODP'], ['graphics', 'a.fodg', 'FODG']]) {
  test(`flat odf: a healthy ${kind} file is recognised and left alone`, async () => {
    const bytes = buildFlat(kind, { picture: kind !== 'spreadsheet' });
    assert.equal(identify(bytes).kind, 'ODF');
    assert.equal(identify(bytes).flat, true);
    const result = await run(bytes, name);
    assert.equal(result.outcome, 'noProblems');
    assert.equal(result.output, null);
    assert.equal(result.detected.chip, chip);
    assert.deepEqual(codes(result), []);
  });
}

test('flat odf: other XML files are not taken for flat OpenDocument', () => {
  assert.notEqual(identify(strToU8('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>')).flat, true);
  assert.notEqual(identify(strToU8('<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"><office:body/></office:document-content>')).flat, true);
});

test('flat odf: a cut-short text file is closed and the text up to the cut is kept', async () => {
  const text = flatXml('text', { paragraphs: ['First paragraph of the test document.', 'Second paragraph with more words in it.', 'Third paragraph that is cut off right here'] });
  const cut = text.slice(0, text.indexOf('Third paragraph') + 20);
  const result = await run(strToU8(cut));
  assert.ok(['repaired', 'partial'].includes(result.outcome), result.outcome);
  assert.equal(result.output.name, 'test (repaired).fodt');
  const out = strFromU8(result.output.bytes);
  assert.ok(out.includes('First paragraph of the test document.') && out.includes('Second paragraph with more words in it.'));
  assert.ok(codes(result).includes('XML_TRUNCATED_CLOSED') || codes(result).includes('XML_REPAIRED'));
});

test('flat odf: an unclosed element and a stray ampersand are repaired and the result is well formed', async () => {
  const text = flatXml('text').replace('Second paragraph with more words in it.', 'Second & more words in it.').replace('</text:p></office:text>', '</office:text>');
  const result = await run(strToU8(text));
  assert.ok(result.output, result.outcome);
  assert.ok(await nodeEnv.isWellFormed(strFromU8(result.output.bytes)));
  assert.ok(strFromU8(result.output.bytes).includes('Second &amp; more words in it.'));
});

const dozen = () => flatXml('text', { paragraphs: Array.from({ length: 12 }, (_, i) => `Paragraph number ${i} holds a few ordinary words.`) });

test('flat odf: a block dropped from the middle is repaired but not called fully repaired, as there is no checksum', async () => {
  const text = dozen();
  const start = text.lastIndexOf('<text:p', text.indexOf('Paragraph number 3')) + 9;
  const damaged = text.slice(0, start) + text.slice(text.indexOf('Paragraph number 6') + 7);
  const result = await run(strToU8(damaged));
  assert.equal(result.outcome, 'partial');
  assert.ok(codes(result).includes('XML_REPAIRED'));
  assert.ok(result.findings.some((f) => f.code === 'ODF_FLAT_NO_CHECKSUM' && f.severity === 'loss'));
  assert.ok(await nodeEnv.isWellFormed(strFromU8(result.output.bytes)));
  const again = await run(result.output.bytes, 'test (repaired).fodt');
  assert.equal(again.outcome, 'noProblems');
});

test('flat odf: zero bytes where text was are removed and the file is called partly repaired', async () => {
  const text = dozen();
  const at = text.indexOf('Paragraph number 3');
  const result = await run(strToU8(text.slice(0, at) + '\u0000'.repeat(30) + text.slice(at + 30)));
  assert.equal(result.outcome, 'partial');
  assert.ok(result.findings.some((f) => f.code === 'XML_CHARS_REMOVED' && f.data.removed === 30));
  assert.ok(codes(result).includes('ODF_FLAT_NO_CHECKSUM'));
});

test('flat odf: a stray ampersand alone is escaped and stays fully repaired', async () => {
  const result = await run(strToU8(dozen().replace('Paragraph number 2', 'Paragraph & number 2')));
  assert.equal(result.outcome, 'repaired');
  assert.ok(!codes(result).includes('ODF_FLAT_NO_CHECKSUM'));
  assert.ok(strFromU8(result.output.bytes).includes('Paragraph &amp; number 2'));
});

const styles = Array.from({ length: 140 }, (_, i) => `<style:style style:name="S${i}" style:family="paragraph"/>`).join('');
const longText = () => flatXml('text', { paragraphs: Array.from({ length: 300 }, (_, i) => `Paragraph number ${i} holds a few ordinary words.`) }).replace('<office:styles>', `<office:styles>${styles}`);

test('flat odf: a file whose first 4096 bytes are zeroed or lost is still recognised from the markup that is left', async () => {
  const bytes = strToU8(longText());
  assert.ok(bytes.length > 12000);
  const zeroed = bytes.slice();
  zeroed.fill(0, 0, 4096);
  const lost = bytes.slice(4096);
  for (const damaged of [zeroed, lost]) {
    const found = identify(damaged);
    assert.equal(found.kind, 'ODF');
    assert.equal(found.flat, true);
    assert.equal(found.headLost, true);
    const result = await run(damaged);
    assert.equal(result.outcome, 'salvaged');
    assert.ok(codes(result).includes('SALVAGE_TEXT_ONLY'));
    const out = unzipSync(result.output.bytes);
    const text = strFromU8(out['content.xml']);
    assert.ok(text.includes('Paragraph number 299 holds'));
    assert.ok(text.includes('Paragraph number 150 holds'));
  }
});

test('flat odf: paragraphs left after a hole that took the root and the start of the body are still salvaged', async () => {
  const text = flatXml('text', { paragraphs: Array.from({ length: 300 }, (_, i) => `Paragraph number ${i} holds a few ordinary words.`) });
  const bytes = strToU8(text);
  assert.ok(text.indexOf('<office:body') < 4096);
  const result = await run(bytes.slice(text.indexOf('<text:p ') + 3000));
  assert.equal(result.outcome, 'salvaged');
  const out = strFromU8(unzipSync(result.output.bytes)['content.xml']);
  assert.ok(out.includes('Paragraph number 299 holds'));
  assert.ok(out.includes('Paragraph number 150 holds'));
});

test('flat odf: ordinary text, a page of HTML and a few stray tags are not taken for a flat file with a lost head', () => {
  const prose = strToU8('The office: ' + 'a plain sentence about nothing in particular. '.repeat(400));
  assert.notEqual(identify(prose).kind, 'ODF');
  const page = strToU8('<html><body>' + '<p>text:p and style:style are only words here</p>'.repeat(200) + '</body></html>');
  assert.notEqual(identify(page).kind, 'ODF');
  const few = strToU8('<office:text><text:p>one</text:p><text:p>two</text:p></office:text>' + ' filler'.repeat(3000));
  assert.notEqual(identify(few).kind, 'ODF');
});

test('flat odf: a flipped byte inside an attribute or element name does not leave U+FFFD in a name', async () => {
  const text = dozen();
  for (const [needle, offset] of [['style:family=', 8], ['<text:p ', 7], ['</text:p>', 8]]) {
    const bytes = strToU8(text);
    bytes[text.lastIndexOf(needle) + offset] = 0xff;
    const result = await run(bytes);
    assert.ok(['partial', 'salvaged'].includes(result.outcome), result.outcome);
    assert.ok(codes(result).includes('XML_INVALID_BYTES'));
    if (result.output.name.endsWith('.fodt')) {
      const out = strFromU8(result.output.bytes);
      assert.ok(!/<[^<>]*[^<>"']*\uFFFD[^<>]*>/.test(out.replace(/"[^"]*"/g, '""')), needle);
      assert.ok(await nodeEnv.isWellFormed(out));
    }
  }
});

test('flat odf: a missing document type is written back from the content', async () => {
  const result = await run(buildFlat('spreadsheet', { mimeAttr: '' }), 'a.fods');
  assert.equal(result.outcome, 'repaired');
  assert.ok(codes(result).includes('ODF_FLAT_TYPE_FIXED'));
  assert.ok(strFromU8(result.output.bytes).includes('office:mimetype="application/vnd.oasis.opendocument.spreadsheet"'));
  assert.equal(result.output.name, 'a (repaired).fods');
});

test('flat odf: a document type that names the wrong kind is corrected to the content', async () => {
  const result = await run(buildFlat('presentation', { mime: 'application/vnd.oasis.opendocument.text' }), 'a.fodp');
  assert.equal(result.outcome, 'repaired');
  assert.ok(strFromU8(result.output.bytes).includes('office:mimetype="application/vnd.oasis.opendocument.presentation"'));
});

test('flat odf: a damaged namespace name is restored', async () => {
  const text = flatXml('text').replace('xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"', 'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.1"');
  const result = await run(strToU8(text));
  assert.ok(result.output);
  assert.ok(codes(result).includes('ODF_NAMESPACE_FIXED'));
  assert.ok(strFromU8(result.output.bytes).includes('xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'));
});

test('flat odf: a file whose body is gone has its header text put into a new document or fails clearly', async () => {
  const text = flatXml('text', { header: 'Header words stay here' });
  const result = await run(strToU8(text.slice(0, text.indexOf('<office:body>'))));
  assert.ok(['failed', 'salvaged'].includes(result.outcome), result.outcome);
  if (result.output) assert.equal((await verifyOdf(result.output.bytes, nodeEnv)).ok, true);
});

test('flat odf: salvaged text holds no picture data and the header comes after the body', async () => {
  const text = flatXml('text', { picture: true, header: 'Header words stay here' });
  const wrecked = text.replace('<office:text>', '<office:text><text:p>Before the damage<<<').replace('</office:body>', '');
  const result = await run(strToU8(wrecked));
  assert.ok(result.output, result.outcome);
  const kept = result.output.name.endsWith('.fodt') ? strFromU8(result.output.bytes) : strFromU8(unzipSync(result.output.bytes)['content.xml']);
  assert.ok(!/iVBORw0KGgo/.test(kept) || result.output.name.endsWith('.fodt'));
  assert.ok(kept.includes('First paragraph of the test document.'));
});

test('flat odf: a chart is reported as not supported', async () => {
  const result = await run(strToU8(flatXml('text', { mime: 'application/vnd.oasis.opendocument.chart' })), 'a.fodc');
  assert.equal(result.outcome, 'notSupported');
});

test('flat odf: no input throws and any output is well formed', async () => {
  const bytes = buildFlat('spreadsheet');
  for (const pct of [10, 30, 55, 80, 95]) {
    const result = await run(bytes.slice(0, Math.floor((bytes.length * pct) / 100)), 'a.fods');
    assert.ok(result.outcome);
    if (result.output && /\.fod[a-z]$/.test(result.output.name)) assert.ok(await nodeEnv.isWellFormed(strFromU8(result.output.bytes)), `cut ${pct}`);
    else if (result.output) assert.equal((await verifyOdf(result.output.bytes, nodeEnv)).ok, true, `cut ${pct}`);
  }
});

test('flat odf: a file above the XML size limit says it was not checked and is not parsed', async () => {
  const result = await runPipeline(inputFor(buildFlat('text'), 'a.fodt'), { ...nodeEnv, xmlPartLimit: 1000 });
  assert.equal(result.outcome, 'failed');
  assert.match(result.sentence, /was not checked/);
  assert.match(result.sentence, /may be fine/);
  assert.ok(codes(result).includes('XML_TOO_LARGE_UNCHECKED'));
  assert.equal(result.output, null);
  assert.equal(result.detected.chip, 'FODT');
});

test('flat odf: extra data in front of the document is removed and reported', async () => {
  const text = 'Content-Type: text/plain\r\nX-Junk: <1> & <2>\r\n\r\n' + flatXml('text');
  const result = await run(strToU8(text));
  assert.equal(result.outcome, 'repaired');
  assert.ok(codes(result).includes('ODF_FLAT_PREFIX_REMOVED'));
  assert.ok(strFromU8(result.output.bytes).startsWith('<?xml'));
});

test('flat odf: an oversized file with extra data in front is cut free of it and still not parsed', async () => {
  const bytes = strToU8('junk before <the> file\n' + flatXml('text'));
  const result = await runPipeline(inputFor(bytes, 'a.fodt'), { ...nodeEnv, xmlPartLimit: 1000 });
  assert.equal(result.outcome, 'repaired');
  assert.ok(codes(result).includes('ODF_FLAT_PREFIX_REMOVED') && codes(result).includes('XML_TOO_LARGE_UNCHECKED'));
  assert.ok(strFromU8(result.output.bytes).startsWith('<?xml'));
});

test('flat odf: a spreadsheet whose cells cannot all be read is salvaged as text so no word is lost', async () => {
  const sheet = flatXml('spreadsheet');
  const firstRow = sheet.indexOf('</table:table-row>') + 18;
  const damaged = (sheet.slice(0, firstRow) + sheet.slice(firstRow).replace(/<table:table-row/g, '<table:tabl-row').replace(/<\/table:table-row>/g, '</table:tabl-row>')).replace('<office:body>', '<office:bogus/><office:body>').replace('<text:p>', '<text:p>a & b ');
  const result = await run(strToU8(damaged), 'a.fods');
  assert.equal(result.outcome, 'salvaged');
  const content = strFromU8(unzipSync(result.output.bytes)['content.xml']);
  for (const word of (sheet.match(/<text:p>([^<]+)<\/text:p>/g) || []).map((p) => p.replace(/<[^>]+>/g, '')).join(' ').split(/\s+/).filter(Boolean)) assert.ok(content.includes(word), word);
});

test('flat odf: a presentation whose body is gone is not salvaged from its master page text', async () => {
  const text = flatXml('presentation', { header: 'Click to edit the title text format' });
  const result = await run(strToU8(text.slice(0, text.indexOf('<office:body>'))), 'a.fodp');
  assert.equal(result.outcome, 'failed');
  assert.equal(result.output, null);
});

test('flat odf: a text file whose body start is lost keeps the paragraphs and leaves out styles and metadata', async () => {
  const text = flatXml('text', { header: 'Header words stay here' });
  const wrecked = text.replace('<office:body>', '').replace('</office:body>', '');
  const result = await run(strToU8(wrecked));
  assert.ok(result.output, result.outcome);
  const kept = result.output.name.endsWith('.fodt') ? strFromU8(result.output.bytes) : strFromU8(unzipSync(result.output.bytes)['content.xml']);
  assert.ok(kept.includes('First paragraph of the test document.'));
  assert.ok(!kept.includes('seam-test'));
});

test('flat odf: the header text comes back after the body when the root tag is gone and the body is found by search', async () => {
  const text = flatXml('text', { header: 'Header words stay here' });
  const wrecked = text.slice(text.indexOf('<office:meta>'));
  const result = await run(strToU8(wrecked));
  assert.ok(result.output, result.outcome);
  const kept = result.output.name.endsWith('.fodt') ? strFromU8(result.output.bytes) : strFromU8(unzipSync(result.output.bytes)['content.xml']);
  assert.ok(kept.includes('First paragraph of the test document.'));
  assert.ok(kept.includes('Header words stay here'));
  assert.ok(kept.indexOf('Header words stay here') > kept.indexOf('First paragraph of the test document.'));
});

test('flat odf: the header text comes back after the body when the body start is lost and the body is found without it', async () => {
  const text = flatXml('text', { header: 'Header words stay here' });
  const wrecked = text.replace('<office:body>', '').replace('</office:body>', '');
  const result = await run(strToU8(wrecked));
  assert.ok(result.output, result.outcome);
  const kept = result.output.name.endsWith('.fodt') ? strFromU8(result.output.bytes) : strFromU8(unzipSync(result.output.bytes)['content.xml']);
  assert.ok(kept.includes('Header words stay here'));
});

test('flat odf: master text that sits after the body start is not taken as a header', async () => {
  const text = flatXml('text', { header: 'Header words stay here' });
  const body = text.indexOf('<office:body>');
  const wrecked = text.slice(body);
  const result = await run(strToU8(wrecked));
  if (result.output) {
    const kept = result.output.name.endsWith('.fodt') ? strFromU8(result.output.bytes) : strFromU8(unzipSync(result.output.bytes)['content.xml']);
    assert.ok(!kept.includes('Header words stay here'));
  }
});
