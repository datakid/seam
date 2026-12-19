import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, constants, inflateRawSync } from 'node:zlib';
import { nodeEnv } from './support/reach/node-env.mjs';
import { crc32 } from '../js/core/crc32.js';
import { recoverDeflateBit } from '../js/core/inflate-tolerant.js';
import { recoverXmlEntries } from '../js/core/bit-recovery.js';
import { recoverEntries } from '../js/core/zip-recover.js';
import { strictRead } from '../js/core/zip-read.js';
import { runPipeline } from '../js/core/pipeline.js';
import { buildDocx, buildXlsx } from '../js/core/salvage.js';
import { buildPptx } from '../js/core/legacy/pptx.js';
import { zipSync, unzipSync } from '../vendor/fflate.module.js';

const run = (name, bytes) => runPipeline({ name, size: bytes.length, buffer: Uint8Array.from(bytes).buffer }, nodeEnv);
const recover = (bytes, data, left = 128000000) => recoverDeflateBit(bytes, data.length, crc32(data), { left });
const damage = (input, bit) => {
  const copy = Uint8Array.from(input);
  copy[bit >>> 3] ^= 1 << (bit & 7);
  return copy;
};

test('CRC matches independent bitwise reference across alignments, tails and incremental updates', () => {
  const data = Uint8Array.from({ length: 2049 }, (_, i) => i * 173 + (i >>> 4));
  for (let start = 0; start < 16; start++) {
    const bytes = data.subarray(start);
    let c = -1;
    for (const b of bytes) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    assert.equal(crc32(bytes), ~c >>> 0);
    assert.equal(crc32(bytes.subarray(31), crc32(bytes.subarray(0, 31))), ~c >>> 0);
  }
});

for (const [name, bytes, part] of [
  ['a.docx', buildDocx(['Repair me']), 'word/document.xml'],
  ['a.xlsx', buildXlsx([{ name: 'One', rows: [] }]), 'xl/workbook.xml'],
  ['a.pptx', buildPptx([{ paragraphs: [] }]), 'ppt/presentation.xml']
]) {
  test(`${name}: recover exact main XML from compressed header, middle and tail damage`, async () => {
    const raw = strictRead(bytes).entries.find(e => e.name === part);
    assert.equal(raw.method, 8);
    for (const offset of [0, raw.csize >>> 1, raw.csize - 3]) {
      const bit = offset * 8 + 1;
      const broken = damage(bytes, raw.dataStart * 8 + bit);
      const strict = strictRead(broken);
      const fixed = recoverXmlEntries(broken, strict, strict.entries).find(e => e.name === part);
      assert.equal(fixed.compressedBit, bit);
      assert.deepEqual(fixed.data, raw.data);
      const result = await run(name, broken);
      assert.equal(result.outcome, 'repaired');
      assert.ok(result.verified && result.findings.some(f => f.code === 'ZIP_DEFLATE_BIT'));
      assert.deepEqual(unzipSync(result.output.bytes)[part], raw.data);
      assert.equal((await run(name, result.output.bytes)).outcome, 'noProblems');
    }
  });
}

test('stored XML: restore a single damaged byte only if the input fails syntax checks', () => {
  const original = new TextEncoder().encode('<doc>sample</doc>');
  for (const [at, mask, expected] of [[0, 255, 'ok'], [6, 3, 'crcMismatch']]) {
    const bytes = zipSync({ 'test.xml': original }, { level: 0 });
    bytes[strictRead(bytes).entries[0].dataStart + at] ^= mask;
    const strict = strictRead(bytes);
    const [entry] = recoverXmlEntries(bytes, strict, strict.entries);
    assert.equal(entry.state, expected);
    if (expected === 'ok') {
      assert.equal(entry.byteRepair, true);
      assert.deepEqual(entry.data, original);
    }
  }
});

test('deflate: stored blocks, fixed tables, dynamic tables and input immutability', () => {
  const data = Buffer.from('<root>' + 'hello world!'.repeat(30) + '</root>');
  for (const options of [{ level: 0 }, { strategy: constants.Z_FIXED }, {}]) {
    const src = deflateRawSync(data, options);
    for (const bit of [1, 11, src.length * 4]) {
      const broken = damage(src, bit);
      const fixed = recover(broken, data);
      assert.equal(fixed?.bit, bit);
      assert.ok(data.equals(fixed.data));
      assert.deepEqual(broken, damage(src, bit));
    }
  }
});

test('deflate: ambiguity, wrong lengths, trailing data, two flips and exhausted budget are rejected', () => {
  const data = Buffer.from('<doc>' + Array.from({ length: 150 }, (_, i) => '<item>Repair ' + i + '</item>').join('') + '</doc>');
  const src = deflateRawSync(data);
  const broken = damage(src, 1);
  assert.equal(recover(broken, data, 10), null);
  assert.equal(recover(broken, data.subarray(1)), null);
  assert.equal(recover(Buffer.concat([broken, Buffer.of(0)]), data), null);
  assert.equal(recover(damage(broken, 355), data), null);
  const ambiguous = Buffer.from('fdHLCYAwEEXRVtJB8vxEhSFF2IFoFlkERewf0YUg3OXc1RyebfuarFy5pjkfSzldMP+evyiKDcWWYkexpxgpDhRHihM+zyQ0CVFClZAldAlhQpmQps/mn81u', 'base64');
  const first = inflateRawSync(damage(ambiguous, 4));
  assert.deepEqual(inflateRawSync(damage(ambiguous, 252)), first);
  assert.equal(recover(ambiguous, first), null);
});

test('deflate: conflicting metadata, duplicate names, malformed XML and foreign copies are skipped', () => {
  for (const text of ['<doc/>', '<doc>']) {
    const bytes = zipSync({ 'test.xml': new TextEncoder().encode(text) });
    const raw = strictRead(bytes).entries[0];
    bytes[raw.dataStart] ^= 2;
    const strict = strictRead(bytes);
    const [entry] = strict.entries;
    const skip = (s, e) => assert.equal(recoverXmlEntries(bytes, s, [e])[0], e);
    skip(strict, { ...entry, copy: 1 });
    skip({ ...strict, entries: [entry, { ...entry, name: 'TEST.XML' }] }, entry);
    if (text === '<doc>') skip(strict, entry);
    bytes[raw.lho + 14] ^= 1;
    skip(strict, entry);
  }
});

test('local scan reuses verified siblings only on request with matching metadata', () => {
  const bytes = buildDocx(['Original']);
  const strict = strictRead(bytes);
  const find = reuse => recoverEntries(bytes, strict.entries, reuse).entries.find(e => e.name === 'word/document.xml');
  const original = strict.entries.find(e => e.name === 'word/document.xml');
  assert.equal(find(true).data, original.data);
  assert.notEqual(find(false).data, original.data);
  const changed = damage(bytes, original.dataStart * 8 + 1);
  const scanned = recoverEntries(changed, strict.entries).entries.find(e => e.name === original.name);
  assert.notEqual(scanned.state, 'ok');
  bytes[original.lho + 14] ^= 1;
  assert.equal(find(true).state, 'crcMismatch');
});

test('streamed ZIP: require consistent signed or unsigned data descriptors', () => {
  const xml = new TextEncoder().encode('<doc>Streamed entry</doc>');
  const zip = zipSync({ 'data.xml': xml });
  const raw = strictRead(zip).entries[0];
  const end = raw.dataStart + raw.csize;
  for (const prefix of [0, 4]) {
    const cd = end + prefix + 12;
    const input = new Uint8Array(zip.length + prefix + 12);
    input.set(zip.subarray(0, end));
    input.set(zip.subarray(end), cd);
    const view = new DataView(input.buffer);
    view.setUint32(input.length - 6, cd, true);
    if (prefix) view.setUint32(end, 0x08074b50, true);
    input.set(zip.subarray(14, 26), end + prefix);
    input.fill(0, 14, 26);
    input[6] |= 8;
    input[cd + 8] |= 8;
    input[raw.dataStart] ^= 2;
    const strict = strictRead(input);
    const read = () => recoverXmlEntries(input, strict, strict.entries)[0];
    assert.deepEqual(read().data, xml);
    for (const pos of [end + prefix, end + prefix + 4, end + prefix + 8, 14, 6]) {
      input[pos] ^= pos === 6 ? 8 : 1;
      assert.notEqual(read().state, 'ok');
      input[pos] ^= pos === 6 ? 8 : 1;
    }
  }
});
