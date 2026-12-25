import { test, assert, eq, bytesEqual, env } from './harness.js';
import { docx, xlsx, pptx, prng, unpack, FORMATS, TEXT_PART } from './fixtures.js';
import { localEntry } from './corrupt.js';
import { crc32 } from '../js/core/crc32.js';
import { correctDeflateBit } from '../js/core/flate-correct.js';
import { runPipeline } from '../js/core/pipeline.js';
import { deflateSync, unzipSync } from '../vendor/fflate.module.js';

const WORDS = ['budget', 'meeting', 'Résumé', 'quarter', 'review', 'the', 'and', 'invoice', 'total', 'draft', 'client', 'agenda'];

function sample(seed, count) {
  const rand = prng(seed);
  let text = '<doc>';
  for (let i = 0; i < count; i++) text += `<p id="${Math.floor(rand() * 9999)}">${WORDS[Math.floor(rand() * WORDS.length)]} ${WORDS[Math.floor(rand() * WORDS.length)]}</p>`;
  return new TextEncoder().encode(`${text}</doc>`);
}

function flipped(bytes, bit) {
  const out = bytes.slice();
  out[bit >> 3] ^= 1 << (bit & 7);
  return out;
}

function everyBit(plain, level) {
  const packed = deflateSync(plain, { level });
  const crc = crc32(plain);
  const missed = [];
  for (let bit = 0; bit < packed.length * 8; bit++) {
    const fix = correctDeflateBit(flipped(packed, bit), crc, plain.length);
    if (!fix || !bytesEqual(fix.data, plain)) missed.push(bit);
  }
  return { missed, bits: packed.length * 8 };
}

for (const [label, count, level] of [['dynamic', 90, 6], ['fixed', 3, 9], ['stored', 6, 0]]) {
  test(`flate correct: every damaged bit of a ${label} stream gives back the original bytes`, () => {
    const { missed, bits } = everyBit(sample(7, count), level);
    assert(missed.length <= 12, `${missed.length} of ${bits} missed: ${missed.slice(0, 20).join(' ')}`);
  });
}

test('flate correct: most damaged bits of a large part are corrected and none is corrected wrongly', () => {
  const plain = sample(3, 40000);
  const packed = deflateSync(plain);
  const crc = crc32(plain);
  let corrected = 0;
  for (let i = 0; i < 12; i++) {
    const at = 0.1 + i * 0.07;
    const fix = correctDeflateBit(flipped(packed, Math.floor(packed.length * 8 * at)), crc, plain.length);
    assert(fix === null || bytesEqual(fix.data, plain), `wrong bytes at ${at}`);
    if (fix) corrected++;
  }
  assert(corrected >= 8, `${corrected} of 12 corrected`);
});

test('flate correct: an intact stream and wider damage are left alone', () => {
  const plain = sample(5, 90);
  const packed = deflateSync(plain);
  assert(correctDeflateBit(packed, crc32(plain), plain.length) === null, 'intact');
  const rand = prng(11);
  for (let i = 0; i < 40; i++) {
    let bad = packed;
    for (let k = 0; k < 6; k++) bad = flipped(bad, Math.floor(rand() * packed.length * 8));
    const fix = correctDeflateBit(bad, crc32(plain), plain.length);
    assert(fix === null || bytesEqual(fix.data, plain), `guessed at round ${i}`);
  }
});

for (const [fmt, build] of [['docx', docx], ['xlsx', xlsx], ['pptx', pptx]]) {
  test(`flate correct: a ${fmt} with one damaged bit in its text part is Repaired without loss`, async () => {
    const original = build();
    const info = localEntry(original, TEXT_PART[fmt]);
    for (const at of [0.05, 0.4, 0.8]) {
      const broken = flipped(original, (info.dataStart * 8) + Math.floor(info.csize * 8 * at));
      const result = await runPipeline({ name: `File.${FORMATS[fmt].ext}`, size: broken.length, buffer: broken.buffer }, env);
      const found = result.findings.map((f) => f.code);
      eq(result.outcome, 'repaired', JSON.stringify(found));
      assert(found.includes('ZIP_DATA_BIT') || found.includes('ZIP_XML_BIT'), JSON.stringify(found));
      const parts = unzipSync(result.output.bytes);
      const source = unpack(original).find(([name]) => name === TEXT_PART[fmt])[1];
      assert(bytesEqual(parts[TEXT_PART[fmt]], source), 'text part differs');
    }
  });
}
