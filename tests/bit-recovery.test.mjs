import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeEnv as env } from './support/reach/node-env.mjs';
import { crc32 } from '../js/core/crc32.js';
import { correctXmlBit, recoverXmlEntries } from '../js/core/bit-recovery.js';
import { verifyPackage } from '../js/core/verify.js';
import { strictRead } from '../js/core/zip-read.js';
import { buildDocx, buildXlsx } from '../js/core/salvage.js';
import { buildPptx } from '../js/core/legacy/pptx.js';
import { example } from '../js/sample.js';
import { runPipeline } from '../js/core/pipeline.js';
import { zipSync, unzipSync } from '../vendor/fflate.module.js';

const encode = (text) => new TextEncoder().encode(text);
const decode = (bytes) => new TextDecoder().decode(bytes);
const run = (bytes) => runPipeline({ name: 'notes.docx', buffer: bytes.slice().buffer, size: bytes.length }, env);
const xml = encode('<doc>Résumé 2026</doc>');

test('bit recovery: every single-bit position is corrected, UTF-8 included, and the input is not changed', () => {
  for (let i = 0; i < xml.length * 8; i++) {
    const bad = xml.slice();
    bad[i >> 3] ^= 1 << (i & 7);
    const fix = correctXmlBit(bad, crc32(xml));
    assert.ok(fix && fix.offset === (i >> 3) && fix.data.every((b, j) => b === xml[j]) && bad[i >> 3] !== xml[i >> 3], `bit ${i}`);
  }
});

test('bit recovery: an intact part is not touched', () => {
  assert.ok(!correctXmlBit(xml, crc32(xml)));
});

test('bit recovery: a two-bit change is not corrected', () => {
  const bad = xml.slice();
  bad[3] ^= 3;
  assert.ok(!correctXmlBit(bad, crc32(xml)));
});

test('bit recovery: malformed XML is rejected even when the checksum matches', () => {
  assert.ok(!correctXmlBit(encode('<b>'), crc32(encode('<c>'))));
});

test('bit recovery: parts over the size limit are skipped', () => {
  assert.ok(!correctXmlBit(new Uint8Array(1048577), 123));
});

test('bit recovery: no guess when the ZIP headers disagree', () => {
  const input = example();
  const strict = strictRead(input);
  const bad = strict.entries.find((entry) => entry.state === 'crcMismatch');
  input[bad.lho + 14] ^= 1;
  assert.ok(recoverXmlEntries(input, strict, [bad])[0].state === 'crcMismatch');
});

test('bit recovery: a healthy document stays unchanged', async () => {
  assert.ok((await run(buildDocx(['Healthy document']))).outcome === 'noProblems');
});

test('bit recovery: the sample is repaired with its exact wording and the copy checks clean', async () => {
  const result = await run(example());
  assert.ok(result.verified && result.findings.some((f) => f.code === 'ZIP_XML_BIT'), 'finding');
  const text = decode(unzipSync(result.output.bytes)['word/document.xml']);
  assert.ok(text.includes('The workshop begins at noon.'), 'wording');
  assert.ok((await run(result.output.bytes)).outcome === 'noProblems', 'second read');
});

for (const [label, bytes, main, attr] of [
  ['workbook', buildXlsx([{ name: 'One', rows: [] }, { name: 'Two', rows: [] }]), 'xl/workbook.xml', 'rId2'],
  ['presentation', buildPptx([{ paragraphs: [] }, { paragraphs: [] }]), 'ppt/presentation.xml', 'rId3']
]) {
  test(`verify: a generated ${label} is accepted`, async () => {
    assert.ok((await verifyPackage(bytes, env)).ok);
  });
  test(`verify: a ${label} with a broken second link is rejected`, async () => {
    const parts = unzipSync(bytes);
    parts[main] = encode(decode(parts[main]).replace(`r:id="${attr}"`, 'r:id="missing"'));
    assert.ok(!(await verifyPackage(zipSync(parts), env)).ok);
  });
}
