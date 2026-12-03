import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDoc, DOC_CODES } from '../js/core/legacy/doc.js';
import { reachResult } from '../js/core/cfb/route.js';
import { identify } from '../js/core/identify.js';
import { buildCfb } from './support/reach/cfb-build.mjs';
import { buildDocStreams, buildWord6, streamsFor } from './support/reach/doc-build.mjs';
import { nodeEnv } from './support/reach/node-env.mjs';
import { strictRead } from '../js/core/zip-read.js';

const read = (options, extra) => readDoc(streamsFor(buildDocStreams(options), extra));
const codes = (r) => r.findings.map((f) => f.code);

test('doc: single-byte text is split into paragraphs at the paragraph mark', () => {
  const r = read({ text: 'First line\rSecond “quoted” line\r' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.paragraphs, ['First line', 'Second “quoted” line']);
  assert.equal(r.stats.mode, 'pieces');
  assert.deepEqual(r.findings, []);
});

test('doc: two-byte text keeps characters outside Latin-1', () => {
  const r = read({ text: 'Café 中文 Ж\r', wide: true });
  assert.deepEqual(r.paragraphs, ['Café 中文 Ж']);
});

test('doc: pieces are joined in character order, not in file order, and may mix widths', () => {
  const r = read({ pieces: [{ text: 'one Ж ', wide: true, at: 0x2000 }, { text: 'two ', at: 0x900 }, { text: 'three\r', at: 0x1000 }] });
  assert.deepEqual(r.paragraphs, ['one Ж two three']);
});

test('doc: tabs, line breaks, hyphens and page breaks become text structure and other controls are dropped', () => {
  const r = read({ text: 'a\tb\u000bc\u001ed\u0001e\u0002f\u000cg\r' });
  assert.deepEqual(r.paragraphs, ['a\tb\nc‑de\u0002f'.replace('\u0002', ''), 'g']);
});

test('doc: field instructions are dropped and field results are kept', () => {
  const r = read({ text: 'See \u0013 HYPERLINK "http://x.example/" \u0014the site\u0015 and page \u0013 PAGE \u0014 3\u0015.\r' });
  assert.deepEqual(r.paragraphs, ['See the site and page  3.']);
  assert.ok(r.stats.fieldCodes > 10);
});

test('doc: a field with no result leaves nothing behind, and nested fields close in order', () => {
  const r = read({ text: 'A\u0013 EMBED Foo \u0015B\u0013 IF \u0013 X \u0014y\u0015 \u0014kept\u0015C\r' });
  assert.deepEqual(r.paragraphs, ['ABkeptC']);
});

test('doc: table cells become one paragraph each and the row end mark leaves no empty paragraph', () => {
  const r = read({ text: 'before\rcell one\u0007cell two\u0007\u0007after\r' });
  assert.deepEqual(r.paragraphs, ['before', 'cell one', 'cell two', 'after']);
});

test('doc: footnotes, endnotes and text boxes follow the body', () => {
  const body = 'Body text\r';
  const ftn = 'Footnote text\r';
  const hdd = 'Header\r';
  const edn = 'Endnote text\r';
  const txbx = 'Box text\r';
  const r = read({ text: body + ftn + hdd + edn + txbx, ccp: { text: body.length, ftn: ftn.length, hdd: hdd.length, edn: edn.length, txbx: txbx.length } });
  assert.deepEqual(r.paragraphs, ['Body text', '', 'Footnote text', '', 'Endnote text', '', 'Box text']);
  assert.deepEqual(r.stats.carried, { footnotes: 13, endnotes: 12, textboxes: 8 });
  assert.equal(r.stats.other.headers, 7);
});

test('doc: headers, comments and header text boxes are used only when nothing else has text', () => {
  const body = '\r';
  const hdd = '\r\rHeader line\r\r';
  const atn = 'Comment text\r';
  const hdrTxbx = 'Header box\r';
  const r = read({ text: body + hdd + atn + hdrTxbx, ccp: { text: body.length, hdd: hdd.length, atn: atn.length, hdrTxbx: hdrTxbx.length } });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.paragraphs, ['', 'Header line', '', 'Comment text', '', 'Header box']);
  assert.deepEqual(r.stats.carried, { headers: 11, comments: 12, headerTextboxes: 10 });
  const withBody = read({ text: 'Body\r' + hdd, ccp: { text: 5, hdd: hdd.length } });
  assert.deepEqual(withBody.paragraphs, ['Body']);
  assert.deepEqual(withBody.stats.carried, {});
});

test('doc: a password-protected document is reported as encrypted and no text is read', () => {
  const r = read({ text: 'secret\r', encrypted: true });
  assert.equal(r.status, 'encrypted');
  assert.deepEqual(r.paragraphs, []);
});

test('doc: text inside a hole is dropped, counted, and the text around it is kept', () => {
  const built = buildDocStreams({ text: 'abcdefghij\r' });
  const r = readDoc({ word: { bytes: built.word, holes: [[0x800 + 3, 0x800 + 6]] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['abcghij']);
  assert.deepEqual(codes(r), ['DOC_TEXT_LOST']);
  assert.equal(r.findings[0].data.chars, 3);
});

test('doc: a stream that ends inside the text keeps the text before the end and counts the rest as lost', () => {
  const built = buildDocStreams({ text: 'abcdefghij\r' });
  const r = readDoc({ word: { bytes: built.word.subarray(0, 0x800 + 4), holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['abcd']);
  assert.deepEqual(codes(r), ['DOC_TEXT_SHORT']);
});

test('doc: the other table stream is used when the one the header names has no usable piece table', () => {
  const built = buildDocStreams({ text: 'hello\r' });
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '0Table': { bytes: built.table, holes: [] }, '1Table': { bytes: new Uint8Array(40), holes: [] } });
  assert.deepEqual(r.paragraphs, ['hello']);
  assert.deepEqual(codes(r), ['DOC_TABLE_OTHER']);
});

test('doc: without a piece table the text is read from the place the header points to', () => {
  const r = read({ text: 'Plain words in a plain document that has lost its table.\r', noClx: true });
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'fixed');
  assert.deepEqual(r.paragraphs, ['Plain words in a plain document that has lost its table.']);
  assert.deepEqual(codes(r), ['DOC_TEXT_SCANNED']);
});

test('doc: without a piece table and without a usable header, runs of text are found by scanning', () => {
  const r = read({ text: 'This sentence survives although every pointer to it is gone from the file.\r', noClx: true, fcMin: 0, fcMac: 0 });
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'scan');
  assert.deepEqual(r.paragraphs, ['This sentence survives although every pointer to it is gone from the file.']);
});

test('doc: a document with no text says so', () => {
  const r = read({ text: '\r' });
  assert.equal(r.status, 'empty');
  assert.deepEqual(r.paragraphs, []);
});

test('doc: an enormous character count in a damaged table does not allocate or hang', () => {
  const built = buildDocStreams({ text: 'short\r', ccp: { text: 0xfffffff0 } });
  new DataView(built.table.buffer).setUint32(5 + 4, 0xfffffff0, true);
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.equal(r.status, 'ok');
  assert.ok(r.paragraphs.join('').startsWith('short'));
  assert.deepEqual(codes(r), ['DOC_TEXT_SHORT']);
  assert.equal(r.stats.lost, 0);
});

test('doc: findings only use documented codes and the reader never throws on cut or changed input', () => {
  const built = buildDocStreams({ text: 'Some text for the fuzz run, with a field \u0013 X \u0014result\u0015 and a table\u0007cell\u0007\u0007.\r', ccp: {} });
  let seed = 7;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed;
  };
  for (let i = 0; i < 400; i++) {
    const word = new Uint8Array(built.word.subarray(0, i % 3 === 0 ? 1 + (next() % built.word.length) : built.word.length));
    const table = new Uint8Array(built.table.subarray(0, i % 5 === 0 ? next() % built.table.length : built.table.length));
    for (let k = 0; k < 4; k++) {
      if (i % 2 === 0 && word.length) word[next() % Math.min(word.length, 600)] = next() & 0xff;
      if (i % 4 === 1 && table.length) table[next() % table.length] = next() & 0xff;
    }
    const r = readDoc({ word: { bytes: word, holes: i % 7 === 0 ? [[next() % 3000, (next() % 3000) + 50]] : [] }, '1Table': { bytes: table, holes: [] }, '0Table': { bytes: table, holes: [] } });
    assert.ok(['ok', 'empty', 'encrypted', 'unreadable'].includes(r.status));
    for (const f of r.findings) assert.ok(DOC_CODES.includes(f.code), f.code);
    for (const p of r.paragraphs) assert.equal(typeof p, 'string');
  }
});

test('doc: missing or empty streams give an unreadable result without throwing', () => {
  assert.equal(readDoc({}).status, 'unreadable');
  assert.equal(readDoc({ word: { bytes: new Uint8Array(0), holes: [] } }).status, 'unreadable');
  assert.equal(readDoc({ word: { bytes: new Uint8Array(20), holes: [] } }).status, 'unreadable');
});

test('doc: a Word 6 document is read from the place the header names, in the code page its fonts use', () => {
  const plain = readDoc({ word: { bytes: buildWord6({ text: 'Caf\u00e9 r\u00e9sum\u00e9\r' }).word, holes: [] } });
  assert.deepEqual(plain.paragraphs, ['Caf\u00e9 r\u00e9sum\u00e9']);
  assert.equal(plain.stats.mode, 'word6');
  const cyrillic = Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x0d]);
  const russian = readDoc({ word: { bytes: buildWord6({ bytes: cyrillic, fonts: [[0, 'Times New Roman'], [204, 'Times New Roman Cyr']] }).word, holes: [] } });
  assert.deepEqual(russian.paragraphs, ['\u041f\u0440\u0438\u0432\u0435\u0442']);
  const chinese = Uint8Array.from([0xc4, 0xe3, 0xba, 0xc3, 0x0d]);
  assert.deepEqual(readDoc({ word: { bytes: buildWord6({ bytes: chinese, fonts: [[134, 'SimSun']] }).word, holes: [] } }).paragraphs, ['\u4f60\u597d']);
});

const docFile = (options, items = []) => {
  const built = buildDocStreams(options);
  return buildCfb([{ path: 'WordDocument', data: built.word }, { path: '1Table', data: built.table }, ...items]).bytes;
};

test('doc route: a .doc becomes a salvaged .docx that passes the package checks and holds the text', async () => {
  const bytes = docFile({ text: 'Quarterly report\rRevenue grew & costs fell <slightly>.\r' });
  const result = await reachResult(identify(bytes), bytes, { name: 'report.doc', buffer: bytes.buffer }, nodeEnv);
  assert.equal(result.outcome, 'salvaged');
  assert.equal(result.detected.chip, 'DOC');
  assert.equal(result.output.name, 'report (salvaged text).docx');
  assert.equal(result.verified, true);
  assert.ok(result.findings.some((f) => f.code === 'SALVAGE_TEXT_ONLY' && f.severity === 'loss'));
  const zip = strictRead(result.output.bytes, 0);
  const xml = new TextDecoder().decode(zip.entries.find((e) => e.name === 'word/document.xml').data);
  assert.ok(xml.includes('Quarterly report'));
  assert.ok(xml.includes('Revenue grew &amp; costs fell &lt;slightly&gt;.'));
  assert.match(result.preview, /^Quarterly report\nRevenue/);
});

test('doc route: a password-protected .doc is not supported and says so', async () => {
  const bytes = docFile({ text: 'x\r', encrypted: true });
  const result = await reachResult(identify(bytes), bytes, { name: 'locked.doc', buffer: bytes.buffer }, nodeEnv);
  assert.equal(result.outcome, 'notSupported');
  assert.match(result.sentence, /password-protected/);
  assert.equal(result.output, null);
});

test('doc route: a .doc with no readable text fails with a reason and no output', async () => {
  const bytes = docFile({ text: '\r' });
  const result = await reachResult(identify(bytes), bytes, { name: 'blank.doc', buffer: bytes.buffer }, nodeEnv);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.output, null);
  assert.ok(result.findings.some((f) => f.code === 'DOC_NO_TEXT'));
});

test('doc route: damage to the container is reported and the readable text is still salvaged', async () => {
  const bytes = docFile({ text: 'Text that is there\r' }, [{ path: 'Data', data: new Uint8Array(9000).fill(7) }]);
  const cut = bytes.subarray(0, bytes.length - 3000);
  const result = await reachResult(identify(cut), cut, { name: 'cut.doc', buffer: cut.buffer }, nodeEnv);
  assert.equal(result.outcome, 'salvaged');
  assert.ok(result.findings.some((f) => f.code === 'LEGACY_CONTAINER_DAMAGED'));
});

test('doc route: without an input and environment the file is still named and not processed', async () => {
  const bytes = docFile({ text: 'x\r' });
  const result = await reachResult(identify(bytes), bytes);
  assert.equal(result.outcome, 'notSupported');
  assert.equal(result.detected.kind, 'LEGACY_DOC');
});
