import { test, assert, eq, bytesEqual, env } from './harness.js';
import { docxEntries, pack, randomBytes, words } from './fixtures.js';
import { strictRead } from '../js/core/zip-read.js';
import { storedLengthFlaw } from '../js/core/inflate-tolerant.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyPackage } from '../js/core/verify.js';
import { deflateSync, inflateSync, strToU8, unzipSync } from '../vendor/fflate.module.js';

const BIN = 'word/vbaProject.bin';

function macroDocx(size) {
  const entries = docxEntries(true).map(([name, data]) => (name === BIN ? [name, randomBytes(31, size)] : [name, data]));
  return pack(entries);
}

function entryOf(bytes, name) {
  const entry = strictRead(bytes, 0).entries.find((e) => e.name === name);
  return entry;
}

function storedBlocks(bytes, entry) {
  const found = [];
  let at = entry.dataStart;
  const end = entry.dataStart + entry.csize;
  while (at < end) {
    const header = bytes[at];
    assert(((header >> 1) & 3) === 0, 'fixture block is not stored');
    const len = bytes[at + 1] | (bytes[at + 2] << 8);
    found.push({ at, len, nlen: at + 3, final: (header & 1) === 1 });
    at += 5 + len;
  }
  return found;
}

async function run(bytes) {
  const copy = bytes.slice();
  return runPipeline({ name: 'Report.docm', size: copy.length, buffer: copy.buffer }, env);
}

function raw(blocks) {
  const parts = [];
  blocks.forEach(([data, final, nlen], index) => {
    const len = data.length;
    const head = Uint8Array.of(final ? 1 : 0, len & 255, len >> 8, (nlen === undefined ? ~len : nlen) & 255, (nlen === undefined ? ~len : nlen) >> 8);
    parts.push(head, data);
  });
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

test('stored length: the fixture holds stored deflate blocks and reads as intact', () => {
  const bytes = macroDocx(150000);
  const entry = entryOf(bytes, BIN);
  eq(entry.state, 'ok');
  const blocks = storedBlocks(bytes, entry);
  assert(blocks.length >= 3, `blocks ${blocks.length}`);
  eq(blocks[blocks.length - 1].final, true);
  const read = strictRead(bytes, 0);
  eq(read.intact, true);
  assert(!read.entries.some((e) => e.flaw), 'no flaw on a valid package');
});

test('stored length: a package with valid stored blocks is No problems found with nothing written', async () => {
  const result = await run(macroDocx(150000));
  eq(result.outcome, 'noProblems', JSON.stringify(result.findings.map((f) => f.code)));
  eq(result.output, null);
});

test('stored length: a damaged length complement in the first stored block is found and repaired', async () => {
  const bytes = macroDocx(150000);
  const original = unzipSync(bytes);
  const entry = entryOf(bytes, BIN);
  const block = storedBlocks(bytes, entry)[0];
  const damaged = bytes.slice();
  damaged[block.nlen] ^= 0x04;
  const read = strictRead(damaged, 0);
  eq(read.intact, false);
  eq(read.entries.find((e) => e.name === BIN).flaw, 'storedLength');
  eq(read.entries.find((e) => e.name === BIN).state, 'ok');
  assert(read.errors.includes('STORED_LENGTH'), read.errors.join(','));
  const result = await run(damaged);
  eq(result.outcome, 'repaired', JSON.stringify(result.findings.map((f) => f.code)));
  const found = result.findings.filter((f) => f.code === 'ZIP_ENTRY_STORED_LENGTH');
  eq(found.length, 1);
  eq(found[0].part, BIN);
  eq(result.verified, true);
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const after = strictRead(out, 0);
  eq(after.intact, true);
  assert(!after.entries.some((e) => e.flaw), 'the output has no flaw');
  const parts = unzipSync(out);
  for (const name of Object.keys(original)) assert(bytesEqual(parts[name], original[name]), `${name} changed`);
  assert((await verifyPackage(out, env, null)).ok, 'verifies');
});

test('stored length: the same damage in a later block and in the final block is found', async () => {
  const bytes = macroDocx(150000);
  const blocks = storedBlocks(bytes, entryOf(bytes, BIN));
  for (const index of [1, blocks.length - 1]) {
    const damaged = bytes.slice();
    damaged[blocks[index].nlen + 1] ^= 0x80;
    const result = await run(damaged);
    eq(result.outcome, 'repaired', `block ${index}`);
    assert(result.findings.some((f) => f.code === 'ZIP_ENTRY_STORED_LENGTH'), `block ${index}`);
  }
});

test('stored length: a damaged length (not the complement) is still a checksum problem, not this finding', async () => {
  const bytes = macroDocx(150000);
  const block = storedBlocks(bytes, entryOf(bytes, BIN))[0];
  const damaged = bytes.slice();
  damaged[block.at + 1] ^= 0x01;
  damaged[block.nlen] ^= 0x01;
  const read = strictRead(damaged, 0);
  assert(read.entries.find((e) => e.name === BIN).state !== 'ok' || read.entries.find((e) => e.name === BIN).flaw === undefined, 'not reported as a complement problem');
  const result = await run(damaged);
  assert(result.outcome !== 'noProblems', result.outcome);
});

test('stored length: the probe tells a bad complement from every other failure', () => {
  const data = randomBytes(5, 3000);
  eq(storedLengthFlaw(raw([[data, true]]), 5000), false);
  eq(storedLengthFlaw(raw([[data, true, 0x1234]]), 5000), true);
  eq(storedLengthFlaw(raw([[new Uint8Array(0), false], [data, true]]), 5000), false);
  eq(storedLengthFlaw(raw([[data.subarray(0, 100), false], [data, true, 0]]), 5000), true);
  const text = strToU8(words(3, 4000));
  eq(storedLengthFlaw(deflateSync(text, { level: 6 }), text.length + 1), false);
  eq(storedLengthFlaw(deflateSync(text, { level: 1 }), text.length + 1), false);
  const cut = raw([[data, true]]).subarray(0, 1500);
  eq(storedLengthFlaw(cut, 5000), false);
  eq(storedLengthFlaw(randomBytes(9, 400), 5000), false);
  eq(storedLengthFlaw(new Uint8Array(0), 5000), false);
});

function bitWriter() {
  const out = [];
  let acc = 0;
  let count = 0;
  const writer = {
    bits(value, width) {
      for (let i = 0; i < width; i++) {
        acc |= ((value >> i) & 1) << count;
        count++;
        if (count === 8) {
          out.push(acc);
          acc = 0;
          count = 0;
        }
      }
    },
    code(value, width) {
      for (let i = width - 1; i >= 0; i--) writer.bits((value >> i) & 1, 1);
    },
    align() {
      if (count > 0) {
        out.push(acc);
        acc = 0;
        count = 0;
      }
    },
    done() {
      writer.align();
      return Uint8Array.from(out);
    }
  };
  return writer;
}

function fixedBlock(writer, text, final) {
  writer.bits(final ? 1 : 0, 1);
  writer.bits(1, 2);
  for (const byte of strToU8(text)) writer.code(0x30 + byte, 8);
  writer.code(0, 7);
}

function storedBlock(writer, data, final) {
  writer.bits(final ? 1 : 0, 1);
  writer.bits(0, 2);
  writer.align();
  writer.bits(data.length, 16);
  writer.bits(~data.length & 0xffff, 16);
  for (const byte of data) writer.bits(byte, 8);
}

test('stored length: a stored block between compressed blocks is checked as well', () => {
  const middle = randomBytes(77, 300);
  const writer = bitWriter();
  fixedBlock(writer, 'abc', false);
  storedBlock(writer, middle, false);
  fixedBlock(writer, 'xyz', true);
  const packed = writer.done();
  const whole = new Uint8Array(3 + middle.length + 3);
  whole.set(strToU8('abc'), 0);
  whole.set(middle, 3);
  whole.set(strToU8('xyz'), 3 + middle.length);
  assert(bytesEqual(inflateSync(packed), whole), 'the hand-built stream is valid');
  eq(storedLengthFlaw(packed, whole.length + 1), false);
  let at = -1;
  for (let i = 0; i + 4 < packed.length; i++) {
    const len = packed[i] | (packed[i + 1] << 8);
    const nlen = packed[i + 2] | (packed[i + 3] << 8);
    if (len === middle.length && (len ^ nlen) === 0xffff) {
      at = i;
      break;
    }
  }
  assert(at > 0, 'the stored block in the middle was located');
  const damaged = packed.slice();
  damaged[at + 2] ^= 0x10;
  eq(storedLengthFlaw(damaged, whole.length + 1), true);
  assert(bytesEqual(inflateSync(damaged), whole), 'the lenient reader still returns the same bytes');
});
