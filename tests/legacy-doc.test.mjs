import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDoc, DOC_CODES } from '../js/core/legacy/doc.js';
import { reachResult } from '../js/core/cfb/route.js';
import { fitParagraphs } from '../js/core/cfb/legacy.js';
import { identify } from '../js/core/identify.js';
import { buildCfb, patternBytes } from './support/reach/cfb-build.mjs';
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

test('doc: text inside a hole is dropped, counted, and the text on each side of it stays in its own paragraph', () => {
  const built = buildDocStreams({ text: 'abcdefghij\r' });
  const r = readDoc({ word: { bytes: built.word, holes: [[0x800 + 3, 0x800 + 6]] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['abc', 'ghij']);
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

test('doc: when the start of the Word stream is destroyed the text is found through the piece table', () => {
  const built = buildDocStreams({ pieces: [{ text: 'The surviving paragraph is long enough to read.\r', at: 0x1000 }] });
  built.word.set(patternBytes(0x400, 5), 0);
  const r = readDoc(streamsFor(built));
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'table');
  assert.deepEqual(r.paragraphs, ['The surviving paragraph is long enough to read.']);
  assert.deepEqual(r.findings.map((f) => f.code), ['DOC_TEXT_SCANNED']);
  assert.equal(r.findings[0].data.mode, 'table');
});

test('doc: noise where the text used to be is not returned as text', () => {
  const built = buildDocStreams({ pieces: [{ text: 'Words that the damage has overwritten.\r', at: 0x100 }, { text: 'Words that are still here and readable.\r', at: 0x1000 }] });
  built.word.set(patternBytes(0x400, 6), 0);
  const r = readDoc(streamsFor(built));
  assert.equal(r.paragraphs.length, 1);
  assert.ok(r.paragraphs[0].endsWith('Words that are still here and readable.'));
  assert.ok(!r.paragraphs.join('').includes('overwritten'));
  assert.ok(r.paragraphs[0].length < 50);
  const none = buildDocStreams({ pieces: [{ text: 'Only text, and the damage has overwritten it.\r', at: 0x100 }] });
  none.word.set(patternBytes(0x400, 8), 0);
  const gone = readDoc(streamsFor(none));
  assert.equal(gone.status, 'empty');
  assert.ok(codes(gone).includes('DOC_TEXT_LOST'));
});

test('doc: when the piece table points only at noise, runs of text elsewhere in the stream are still found', () => {
  const built = buildDocStreams({ pieces: [{ text: 'Words that the damage has overwritten.\r', at: 0x100 }], wordLength: 0x3000 });
  built.word.set(patternBytes(0x400, 9), 0);
  built.word.set(new TextEncoder().encode('A separate run of readable words that no piece points to.\r'), 0x2000);
  const r = readDoc(streamsFor(built));
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'scan');
  assert.ok(r.paragraphs.join('').includes('A separate run of readable words'));
  assert.equal(r.findings.find((f) => f.code === 'DOC_TEXT_SCANNED').data.mode, 'scan');
});

test('doc: a scan for text stops at the size limit and returns what came before it', () => {
  const line = 'Every one of these lines is a readable sentence of the same length.\r';
  const text = line.repeat(400);
  const built = buildDocStreams({ text, noClx: true, fcMin: 0, fcMac: 0 });
  const full = readDoc(streamsFor(built));
  assert.equal(full.status, 'ok');
  assert.equal(full.stats.mode, 'scan');
  assert.equal(full.paragraphs.length, 400);
  const capped = readDoc(streamsFor(built), { scanLimit: 1000 });
  assert.equal(capped.status, 'ok');
  assert.equal(capped.stats.mode, 'scan');
  const kept = capped.paragraphs.join('').length;
  assert.ok(kept > 0 && kept <= 1000, `kept ${kept}`);
  assert.ok(capped.paragraphs.length < 20);
  assert.equal(capped.paragraphs[0], full.paragraphs[0]);
  assert.ok(codes(capped).includes('DOC_TEXT_SCANNED'));
});

const NOTE_BODY = 'Alpha\u0002 beta\u0002 gamma.\r';
const FOOT_STORY = '\u0002 First note.\r(\u0002) Second note.\r';
const noteDoc = (extra = {}) => buildDocStreams({
  text: NOTE_BODY + FOOT_STORY,
  ccp: { ftn: FOOT_STORY.length },
  notes: { footnotes: { refs: [5, 11], starts: [0, FOOT_STORY.indexOf('(')] } },
  ...extra
});

test('doc: footnote marks are kept in the body and in front of the note text', () => {
  const r = readDoc(streamsFor(noteDoc()));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.paragraphs, ['Alpha[1] beta[2] gamma.', '', '[1] First note.', '([2]) Second note.']);
});

test('doc: endnote marks are roman numbers and do not mix with footnote marks', () => {
  const body = 'One\u0002 two\u0002 three\u0002.\r';
  const foot = '\u0002 Foot.\r';
  const end = '\u0002 End one.\r\u0002 End two.\r';
  const built = buildDocStreams({
    text: body + foot + end,
    ccp: { ftn: foot.length, edn: end.length },
    notes: { footnotes: { refs: [8], starts: [0] }, endnotes: { refs: [3, 15], starts: [0, end.indexOf('\u0002', 1)] } }
  });
  const r = readDoc(streamsFor(built));
  assert.deepEqual(r.paragraphs, ['One[i] two[1] three[ii].', '', '[1] Foot.', '', '[i] End one.', '[ii] End two.']);
});

test('doc: a lost reference mark leaves the other marks with their own numbers', () => {
  const built = noteDoc();
  const r = readDoc(streamsFor(built, { holes: [[0x800 + 5, 0x800 + 6]] }));
  const body = r.paragraphs.slice(0, r.paragraphs.indexOf('')).join('|');
  assert.ok(body.includes('beta[2]'));
  assert.ok(!body.includes('[1]'));
  assert.ok(r.paragraphs.includes('[1] First note.'));
});

test('doc: note lists that do not hold together give no marks and the text as before', () => {
  const built = buildDocStreams({
    text: NOTE_BODY + FOOT_STORY,
    ccp: { ftn: FOOT_STORY.length },
    notes: { footnotes: { refs: [11, 5], starts: [0, FOOT_STORY.indexOf('(')] } }
  });
  const r = readDoc(streamsFor(built));
  assert.deepEqual(r.paragraphs, ['Alpha beta gamma.', '', ' First note.', '() Second note.']);
});

test('doc: after a lost container head, sectors of noise in the Word stream are lost text, not text', () => {
  const pieces = [{ text: 'These words sat in the sectors that the damage has overwritten.\r', at: 0x800 }, { text: 'These words sit further on and are still readable.\r', at: 0x1400 }];
  const built = buildDocStreams({ pieces });
  built.word.set(patternBytes(0x400, 12), 0x800);
  const r = readDoc(streamsFor(built), { rebuilt: true });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.paragraphs.filter((p) => p.trim() !== ''), ['These words sit further on and are still readable.']);
  assert.ok(codes(r).includes('DOC_TEXT_LOST'));
  assert.ok(r.stats.lost > 0);
});

test('doc: after a lost container head, text with many different byte values is still text when its sector is not noise', () => {
  const words = Array.from({ length: 70 }, (_, i) => `Wörter${i}äöüß`).join(' ');
  const built = buildDocStreams({ pieces: [{ text: `${words}\r`, at: 0x800 }] });
  const r = readDoc(streamsFor(built), { rebuilt: true });
  assert.equal(r.status, 'ok');
  assert.equal(r.paragraphs.length, 1);
  assert.ok(!codes(r).includes('DOC_TEXT_LOST'));
});

test('doc: a scan for text does not return image metadata, fill bytes or runs with no words', () => {
  const ascii = (text) => new TextEncoder().encode(text);
  const built = buildDocStreams({ text: 'x\r', noClx: true, fcMin: 0, fcMac: 0, wordLength: 0x4000 });
  built.word.fill(0, 0x40);
  built.word.set(ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"> <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'), 0x1000);
  built.word.set(ascii('iCCPPhotoshop ICC profile and some more of its words'), 0x1400);
  built.word.fill(0xff, 0x1800, 0x1a00);
  const noise = patternBytes(200, 3).map((b) => (b % 94) + 0x20);
  built.word.set(noise, 0x1c00);
  built.word.set(ascii('A run of ordinary readable words that is the only text in this stream.\r'), 0x2000);
  const r = readDoc(streamsFor(built));
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'scan');
  assert.deepEqual(r.paragraphs, ['A run of ordinary readable words that is the only text in this stream.']);
});

test('doc: a scan for text leaves out the words stored inside pictures and colour profiles', () => {
  const ascii = (text) => new TextEncoder().encode(text);
  const be = (n, bytes = 4) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - 1 - i))) & 255);
  const chunk = (type, data) => [...be(data.length), ...ascii(type), ...data, 0, 0, 0, 0];
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), ...chunk('tEXt', [...ascii('Comment'), 0, ...ascii('Pasted from the old reference sheet of the previous year')]), ...chunk('IEND', [])];
  const comment = ascii('Created by an image program with its own long comment');
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, ...be(16, 2), ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xfe, ...be(comment.length + 2, 2), ...comment, 0xff, 0xda, ...be(8, 2), 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0xd9];
  const profile = new Uint8Array(160);
  new DataView(profile.buffer).setUint32(0, 160);
  profile.set(ascii('acsp'), 36);
  profile.set(ascii('U.S. Web Coated (SWOP) v2 printing condition'), 100);
  const built = buildDocStreams({ text: 'x\r', noClx: true, fcMin: 0, fcMac: 0, wordLength: 0x4000 });
  built.word.fill(0, 0x40);
  built.word.set(png, 0x400);
  built.word.set(jpeg, 0x800);
  built.word.set(profile, 0xc00);
  built.word.set(ascii('A run of ordinary readable words that is the only text in this stream.\r'), 0x2000);
  const r = readDoc(streamsFor(built));
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'scan');
  assert.deepEqual(r.paragraphs, ['A run of ordinary readable words that is the only text in this stream.']);
  const only = buildDocStreams({ text: 'x\r', noClx: true, fcMin: 0, fcMac: 0, wordLength: 0x4000 });
  only.word.fill(0, 0x40);
  only.word.set(png, 0x400);
  const none = readDoc(streamsFor(only));
  assert.equal(none.status, 'empty');
  assert.deepEqual(none.paragraphs, []);
});

test('doc: random bytes where the header was do not make a document look password-protected', () => {
  const r = read({ text: 'Some readable words in a damaged file.\r', encrypted: true, ident: 0x1234, noClx: true });
  assert.notEqual(r.status, 'encrypted');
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

test('doc: a run of zero bytes that no hole declares is treated as a hole', () => {
  const built = buildDocStreams({ text: 'before' + 'X'.repeat(40) + 'after\r' });
  built.word.fill(0, 0x800 + 6, 0x800 + 46);
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['before', 'after']);
  assert.deepEqual(codes(r), ['DOC_TEXT_LOST']);
  assert.equal(r.findings[0].data.chars, 40);
});

test('doc: a zero fill over whole two-byte characters drops them and splits the paragraph', () => {
  const built = buildDocStreams({ text: '\u0414\u0415' + '\u0416'.repeat(30) + '\u0417\u0418\r', wide: true });
  built.word.fill(0, 0x800 + 4, 0x800 + 4 + 60);
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['\u0414\u0415', '\u0417\u0418']);
  assert.deepEqual(codes(r), ['DOC_TEXT_LOST']);
  assert.equal(r.findings[0].data.chars, 30);
});

function pieceAfterZeroFill(first, from) {
  const built = buildDocStreams({ pieces: [{ text: first, wide: true }, { text: '\u0416'.repeat(8) + 'ab\r', wide: true }] });
  const end = 0x800 + first.length * 2;
  built.word.fill(0, end + from, end + 16);
  return readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
}

test('doc: a zero fill that starts inside the last character of a text piece drops that character and splits the paragraph', () => {
  for (const from of [-2, -1]) {
    const r = pieceAfterZeroFill('\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440', from);
    assert.deepEqual(r.paragraphs, ['\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438', 'ab'], `from ${from}`);
    assert.deepEqual(codes(r), ['DOC_TEXT_LOST']);
  }
});

test('doc: a piece that ends in punctuation before zeros keeps it', () => {
  const r = pieceAfterZeroFill('\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440.', -1);
  assert.deepEqual(r.paragraphs, ['\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440.', 'ab']);
});

test('doc: a hole over the piece table is not read as a piece table that points into the header', () => {
  const built = buildDocStreams({ text: 'Plain words in two-byte units\r', wide: true });
  const whole = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.equal(whole.stats.mode, 'pieces');
  const table = built.table.slice();
  table.fill(0, 16, 40);
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: table, holes: [[16, 40]] } });
  assert.notEqual(r.stats.mode, 'pieces');
  assert.ok(codes(r).includes('DOC_TEXT_SCANNED'));
  assert.ok(r.paragraphs.join(' ').includes('Plain words in two-byte units'));
});

test('doc: a zero fill that starts in the last character of a piece also drops a letter that follows spaces and a character that follows Chinese text', () => {
  for (const [first, from] of [['\u0412\u043e\u0434\u043d\u0438 \u0441', -1], ['\u4e2d\u6587\u6587\u672c\u6587\u672c\u6587\u672c\u8c22', -1]]) {
    const r = pieceAfterZeroFill(first, from);
    assert.deepEqual(r.paragraphs, [first.slice(0, -1), 'ab'], first);
  }
});

test('doc: two-byte text that ends in zero padding claims no loss', () => {
  const built = buildDocStreams({ text: 'Plain words in two-byte units\r', wide: true });
  const r = readDoc({ word: { bytes: built.word, holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.deepEqual(r.paragraphs, ['Plain words in two-byte units']);
  assert.deepEqual(r.findings, []);
});

test('doc: text after a stream end never joins the paragraph that was cut', () => {
  const built = buildDocStreams({ pieces: [{ text: 'tail\r', at: 0x1000 }, { text: 'head of a paragraph that is cut', at: 0x900 }, { text: ' and its end\r', at: 0x1200 }] });
  const r = readDoc({ word: { bytes: built.word.subarray(0, 0x1100), holes: [] }, '1Table': { bytes: built.table, holes: [] } });
  assert.ok(r.paragraphs.every((p) => !p.includes('cut and')));
  assert.ok(codes(r).includes('DOC_TEXT_SHORT'));
});

const cyrillicBytes = () => Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x20, 0xec, 0xe8, 0xf0, 0x0d]);
const word6Fonts = [[0, 'Times New Roman'], [204, 'Times New Roman Cyr']];
const fontTableAt = (bytes) => 0x300 + bytes.length + 16;
const narrowEnglish = () => new TextEncoder().encode('Plain English text\r');

const japanese = [0x82b1, 0x82f1, 0x41, 0x0d, 0xb1, 0x1093, 0x0d];
const japaneseFonts = [[0, 'Times New Roman'], [128, 'MS Mincho']];

test('doc: Far East Word 6 text is read as 16-bit units in the code page of its font table', () => {
  const r = readDoc({ word: { bytes: buildWord6({ units: japanese, fonts: japaneseFonts, ident: 0xa697, lid: 0x0411 }).word, holes: [] } });
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'word6');
  assert.deepEqual(r.paragraphs, ['\u3053\u3093A', '\uff71\u201c']);
  assert.deepEqual(r.findings, []);
});

test('doc: each Far East Word 6 identifier reads its own double-byte code page', () => {
  const korean = readDoc({ word: { bytes: buildWord6({ units: [0xbbf5, 0x0d], fonts: [[129, 'Batang']], ident: 0xa698 }).word, holes: [] } });
  assert.deepEqual(korean.paragraphs, ['\uc0c8']);
  const simplified = readDoc({ word: { bytes: buildWord6({ units: [0xb4b4, 0x0d], fonts: [[134, 'SimSun']], ident: 0xa699 }).word, holes: [] } });
  assert.deepEqual(simplified.paragraphs, ['\u521b']);
  const traditional = readDoc({ word: { bytes: buildWord6({ units: [0xabd8, 0x0d], fonts: [[136, 'PMingLiU']], ident: 0xa69a }).word, holes: [] } });
  assert.deepEqual(traditional.paragraphs, ['\u5efa']);
});

test('doc: Far East Word 6 text whose font table is lost is read in the code page of the identifier and says so', () => {
  const built = buildWord6({ units: japanese, fonts: japaneseFonts, ident: 0xa697 }).word;
  built.fill(0, 0xd0, 0xd8);
  const r = readDoc({ word: { bytes: built, holes: [] } });
  assert.deepEqual(r.paragraphs, ['\u3053\u3093A', '\uff71\u201c']);
  assert.ok(codes(r).includes('DOC_CODEPAGE_GUESSED'));
});

test('doc: Far East Word 6 text that survives a lost font table says that the code page was guessed', () => {
  const units = [0x82b1, 0x82f1, 0x82b1, 0x82f1, 0x82b1, 0x82f1, 0x0d];
  const built = buildWord6({ units, fonts: japaneseFonts, ident: 0xa697 }).word;
  const fontAt = built[0xd0] | (built[0xd1] << 8);
  const fontLength = built[0xd4] | (built[0xd5] << 8);
  const holes = [[0x300, 0x307], [fontAt, fontAt + fontLength]];
  for (const [from, to] of holes) built.fill(0, from, to);
  const r = readDoc({ word: { bytes: built, holes } });
  assert.ok(codes(r).includes('DOC_TEXT_LOST'));
  assert.ok(codes(r).includes('DOC_CODEPAGE_GUESSED'));
});

test('doc: a hole inside Far East Word 6 text removes whole characters', () => {
  const built = buildWord6({ units: japanese, fonts: japaneseFonts, ident: 0xa697 }).word;
  const r = readDoc({ word: { bytes: built, holes: [[0x301, 0x303]] } });
  assert.ok(codes(r).includes('DOC_TEXT_LOST'));
  assert.ok(r.paragraphs.join('').includes('A'));
  assert.ok(!r.paragraphs.join('').includes('\u3093'));
});

test('doc: a Word 6 document whose font table is readable carries no code page finding', () => {
  const bytes = cyrillicBytes();
  const r = readDoc({ word: { bytes: buildWord6({ bytes, fonts: word6Fonts }).word, holes: [] } });
  assert.deepEqual(r.paragraphs, ['\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440']);
  assert.deepEqual(r.findings, []);
});

test('doc: a Word 6 document that lost its font table says the code page is a guess when the text has accents or other scripts', () => {
  const bytes = cyrillicBytes();
  const at = fontTableAt(bytes);
  const cut = readDoc({ word: { bytes: buildWord6({ bytes, fonts: word6Fonts }).word.subarray(0, at), holes: [] } });
  assert.ok(codes(cut).includes('DOC_CODEPAGE_GUESSED'));
  const zeroed = buildWord6({ bytes, fonts: word6Fonts }).word;
  zeroed.fill(0, at, at + 20);
  assert.ok(codes(readDoc({ word: { bytes: zeroed, holes: [] } })).includes('DOC_CODEPAGE_GUESSED'));
  const holedBytes = buildWord6({ bytes, fonts: word6Fonts }).word;
  holedBytes.fill(0, at + 2, at + 6);
  assert.ok(codes(readDoc({ word: { bytes: holedBytes, holes: [[at + 2, at + 6]] } })).includes('DOC_CODEPAGE_GUESSED'));
});

test('doc: plain English text in a Word 6 document without a font table needs no code page finding', () => {
  const built = buildWord6({ text: 'Plain English text\r' });
  const r = readDoc({ word: { bytes: built.word.subarray(0, fontTableAt(narrowEnglish())), holes: [] } });
  assert.deepEqual(r.paragraphs, ['Plain English text']);
  assert.deepEqual(codes(r), []);
});

test('doc: a fast-saved Word 6 document without a readable piece table says it was read in file order', () => {
  const built = buildWord6({ text: 'Fast saved text\r' });
  built.word[0x0a] = 0x04;
  const r = readDoc({ word: { bytes: built.word, holes: [] } });
  assert.equal(r.stats.mode, 'word6');
  assert.deepEqual(r.findings.map((f) => [f.code, f.data.mode]), [['DOC_TEXT_SCANNED', 'fixed']]);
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

test('doc route: text that does not fit in one XML part is cut at the limit, with a finding, and the output still verifies', async () => {
  const text = Array.from({ length: 600 }, (_, i) => `Line number ${i} of a text that is longer than the limit allows.\r`).join('');
  const bytes = docFile({ text });
  const env = { ...nodeEnv, xmlPartLimit: 20000 };
  const result = await reachResult(identify(bytes), bytes, { name: 'long.doc', buffer: bytes.buffer }, env);
  assert.equal(result.outcome, 'salvaged');
  assert.equal(result.verified, true);
  assert.ok(result.findings.some((f) => f.code === 'DOC_TEXT_TOO_LARGE' && f.severity === 'loss'));
  const zip = strictRead(result.output.bytes, 0);
  const xml = new TextDecoder().decode(zip.entries.find((e) => e.name === 'word/document.xml').data);
  assert.ok(xml.length <= 20000, `document.xml ${xml.length}`);
  assert.ok(xml.includes('Line number 0 of'));
  assert.ok(!xml.includes('Line number 599 of'));
  const whole = await reachResult(identify(bytes), bytes, { name: 'long.doc', buffer: bytes.buffer }, nodeEnv);
  assert.ok(!whole.findings.some((f) => f.code === 'DOC_TEXT_TOO_LARGE'));
});

test('doc route: fitParagraphs keeps what fits, clips one long paragraph, and never splits a surrogate pair', () => {
  const small = ['one', 'two'];
  assert.deepEqual(fitParagraphs(small, 100000), { kept: small, cut: false });
  const one = fitParagraphs(['x'.repeat(10000)], 4096 + 500);
  assert.equal(one.cut, true);
  assert.equal(one.kept.length, 1);
  assert.ok(one.kept[0].length > 300 && one.kept[0].length <= 500);
  const pairs = fitParagraphs(['\u{1F600}'.repeat(500)], 4096 + 54 + 7);
  assert.equal(pairs.cut, true);
  assert.ok(pairs.kept.every((p) => !/[\ud800-\udbff]$/.test(p)));
  const lead = fitParagraphs(['first', 'y'.repeat(5000)], 4096 + 200);
  assert.deepEqual(lead.kept[0], 'first');
  assert.equal(lead.cut, true);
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

test('doc: a scan keeps form lines made of labels and underscore leaders, and still drops a run of leaders alone', () => {
  const ascii = (text) => new TextEncoder().encode(text);
  const built = buildDocStreams({ text: 'x\r', noClx: true, fcMin: 0, fcMac: 0, wordLength: 0x4000 });
  built.word.fill(0, 0x40);
  const form = `${' '.repeat(40)}Todays Date __________  Date Needed________${' '.repeat(30)}\rTeachers Name____________________________${' '.repeat(20)}\r\rCopy Quantity_____________________________\r`;
  built.word.set(ascii(form), 0x1000);
  built.word.set(ascii(`${'_'.repeat(60)}${' '.repeat(10)}${'-'.repeat(40)}${' '.repeat(10)}`), 0x2000);
  const r = readDoc(streamsFor(built));
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.mode, 'scan');
  assert.ok(r.paragraphs.some((p) => p.includes('Teachers Name____')));
  assert.ok(r.paragraphs.some((p) => p.includes('Todays Date __________')));
  assert.ok(!r.paragraphs.some((p) => /^[_\s-]+$/.test(p) && p.trim() !== ''));
});
