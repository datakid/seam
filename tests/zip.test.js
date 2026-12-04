import { test, assert, eq, bytesEqual } from './harness.js';
import { Zip, ZipDeflate } from '../vendor/fflate.module.js';
import { docx, xlsx, pptx, docm, unpack, words, randomBytes } from './fixtures.js';
import { deleteDirectory, prefixRandom, truncate, localEntry } from './corrupt.js';
import { identify } from '../js/core/identify.js';
import { strictRead, normalizeName } from '../js/core/zip-read.js';
import { recoverEntries, mergeEntries } from '../js/core/zip-recover.js';
import { writeZip } from '../js/core/zip-write.js';
import { crc32 } from '../js/core/crc32.js';

const BUILDERS = { docx, xlsx, pptx, docm };

function streamed(entries) {
  const chunks = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const [name, data] of entries) {
    const file = new ZipDeflate(name, { level: 6 });
    zip.add(file);
    file.push(data, true);
  }
  zip.end();
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function sameParts(recovered, original) {
  const map = new Map(recovered.map((e) => [e.name, e]));
  for (const [name, data] of original) {
    const entry = map.get(name);
    assert(entry, `missing ${name}`);
    assert(entry.state === 'ok', `${name} state ${entry.state}`);
    assert(bytesEqual(entry.data, data), `${name} differs`);
  }
}

test('crc32 matches the known check value', () => {
  eq(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

for (const name of ['docx', 'xlsx', 'pptx', 'docm']) {
  test(`strict read: ${name} is intact`, () => {
    const read = strictRead(BUILDERS[name](), 0);
    assert(read.intact, `errors: ${read.errors}`);
  });
}

test('C16: an untouched file is intact under the strict read', () => {
  for (const build of [docx, xlsx, pptx]) assert(strictRead(build(), 0).intact, 'intact');
});

test('C2: central directory removed, recovery returns every part byte-identical', () => {
  for (const name of ['docx', 'xlsx', 'pptx']) {
    const original = BUILDERS[name]();
    const broken = deleteDirectory(original);
    assert(!strictRead(broken, 0).intact, 'strict should fail');
    const result = recoverEntries(broken);
    sameParts(result.entries, unpack(original));
    assert(!result.endsEarly, 'a removed directory is not flagged as cut short');
  }
});

test('C17: docm with the directory removed keeps vbaProject.bin byte-identical', () => {
  const original = docm();
  const result = recoverEntries(deleteDirectory(original));
  sameParts(result.entries, unpack(original));
  assert(result.entries.some((e) => e.name === 'word/vbaProject.bin'), 'vbaProject.bin present');
});

test('C3: 512 random bytes in front are detected and the strict read works with the offset', () => {
  const original = docx();
  const prefixed = prefixRandom(original);
  const id = identify(prefixed);
  eq(id.prefixGarbage, 512);
  const read = strictRead(prefixed, id.prefix);
  assert(read.intact, `prefixed strict read: ${read.errors}`);
  sameParts(read.entries, unpack(original));
  sameParts(recoverEntries(prefixed).entries, unpack(original));
});

test('C1: truncation produces partial entries or an early end', () => {
  for (const name of ['docx', 'xlsx', 'pptx']) {
    for (const fraction of [0.5, 0.75, 0.9, 0.99]) {
      const broken = truncate(BUILDERS[name](), fraction);
      assert(!strictRead(broken, 0).intact, 'strict should fail');
      const result = recoverEntries(broken);
      const flagged = result.endsEarly || result.entries.some((e) => e.state === 'partial' || e.state === 'unreadable');
      assert(flagged, `${name} ${fraction} not flagged`);
    }
  }
});

test('truncation inside the last stored entry reports a partial prefix', () => {
  const original = docx();
  const info = localEntry(original, 'word/media/image1.png');
  const broken = original.slice(0, info.dataStart + 30);
  const result = recoverEntries(broken);
  const png = result.entries.find((e) => e.name === 'word/media/image1.png');
  eq(png.state, 'partial');
  eq(png.data.length, 30);
});

test('bit flip in a stored entry gives crcMismatch and keeps the data', () => {
  const original = docx();
  const info = localEntry(original, 'word/media/image1.png');
  const broken = original.slice();
  broken[info.dataStart + 40] ^= 0xff;
  const read = strictRead(broken, 0);
  assert(!read.intact, 'strict should fail');
  eq(read.entries.find((e) => e.name === 'word/media/image1.png').state, 'crcMismatch');
  const result = recoverEntries(broken);
  eq(result.entries.find((e) => e.name === 'word/media/image1.png').state, 'crcMismatch');
});

test('bit flips inside a deflate stream keep the bytes produced so far', () => {
  const original = docx();
  const info = localEntry(original, 'word/document.xml');
  const broken = original.slice();
  const start = info.dataStart + Math.floor(info.csize / 2) - 32;
  for (let i = 0; i < 64; i++) broken[start + i] ^= 0xff;
  const result = recoverEntries(broken);
  const part = result.entries.find((e) => e.name === 'word/document.xml');
  assert(part.state === 'partial' || part.state === 'crcMismatch', `state ${part.state}`);
  assert(part.data.length > 0, 'some bytes recovered');
});

test('data descriptors: streamed archives recover without a directory', () => {
  const entries = [['a.txt', new TextEncoder().encode(words(1, 400))], ['b/c.xml', new TextEncoder().encode('<r>' + words(2, 300) + '</r>')], ['empty.txt', new Uint8Array(0)]];
  const archive = streamed(entries);
  assert(strictRead(archive, 0).intact, 'strict read of streamed archive');
  const eocd = archive.length - 22;
  let cd = -1;
  for (let i = eocd; i >= 0; i--) {
    if (archive[i] === 0x50 && archive[i + 1] === 0x4b && archive[i + 2] === 1 && archive[i + 3] === 2) cd = i;
    if (archive[i] === 0x50 && archive[i + 1] === 0x4b && archive[i + 2] === 7 && archive[i + 3] === 8) break;
  }
  const result = recoverEntries(archive.slice(0, cd));
  const names = result.entries.map((e) => e.name);
  assert(names.includes('a.txt') && names.includes('b/c.xml'), `names ${names}`);
  for (const [name, data] of entries.filter(([n]) => n !== 'empty.txt')) {
    const entry = result.entries.find((e) => e.name === name);
    eq(entry.state, 'ok');
    assert(bytesEqual(entry.data, data), `${name} bytes`);
  }
});

function storedStream(data, size) {
  const parts = [];
  for (let at = 0; at < data.length || at === 0; at += size) {
    const chunk = data.subarray(at, at + size);
    const last = at + size >= data.length;
    parts.push(Uint8Array.of(last ? 1 : 0, chunk.length & 255, chunk.length >> 8, ~chunk.length & 255, (~chunk.length >> 8) & 255), chunk);
    if (last) break;
  }
  return concat(parts);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function field(size, write) {
  const out = new Uint8Array(size);
  write(new DataView(out.buffer));
  return out;
}

function descriptorArchive(entries, blockSize) {
  const body = [];
  const directory = [];
  const placed = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const label = new TextEncoder().encode(name);
    const packed = storedStream(data, blockSize);
    const crc = crc32(data);
    const local = field(30, (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 8, true);
      v.setUint16(8, 8, true);
      v.setUint16(26, label.length, true);
    });
    const descriptor = field(16, (v) => {
      v.setUint32(0, 0x08074b50, true);
      v.setUint32(4, crc, true);
      v.setUint32(8, packed.length, true);
      v.setUint32(12, data.length, true);
    });
    const central = field(46, (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 20, true);
      v.setUint16(8, 8, true);
      v.setUint16(10, 8, true);
      v.setUint32(16, crc, true);
      v.setUint32(20, packed.length, true);
      v.setUint32(24, data.length, true);
      v.setUint16(28, label.length, true);
      v.setUint32(42, offset, true);
    });
    placed.push({ name, start: offset + 30 + label.length, size: packed.length });
    body.push(local, label, packed, descriptor);
    directory.push(central, label);
    offset += local.length + label.length + packed.length + descriptor.length;
  }
  const dir = concat(directory);
  const end = field(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, entries.length, true);
    v.setUint16(10, entries.length, true);
    v.setUint32(12, dir.length, true);
    v.setUint32(16, offset, true);
  });
  return { bytes: concat([...body, dir, end]), placed, directoryAt: offset };
}

function droppedBlock(entries, index, blockSize = 20000) {
  const built = descriptorArchive(entries, blockSize);
  const first = built.placed[0];
  const from = first.start + index * (blockSize + 5);
  const broken = concat([built.bytes.subarray(0, from), built.bytes.subarray(from + blockSize + 5)]);
  return { archive: built.bytes, broken, directoryAt: built.directoryAt - (blockSize + 5) };
}

test('data descriptors: an entry that lost a whole block inside its stream is not called ok', () => {
  const xml = new TextEncoder().encode('<r>' + words(2, 3000) + '</r>');
  const entries = [['big.bin', randomBytes(3, 200000)], ['next.xml', xml], ['last.xml', xml]];
  const { broken } = droppedBlock(entries, 1);
  const strict = strictRead(broken, 0);
  for (const hints of [[], strict.entries]) {
    const result = recoverEntries(broken, hints);
    const big = result.entries.find((e) => e.name === 'big.bin');
    assert(big.state === 'partial' || big.state === 'crcMismatch', `state ${big.state} with ${hints.length} hints`);
    assert(big.data.length > 0, 'the bytes that are there are kept');
    assert(big.data.length < 200000, 'and no more than there are');
    for (const name of ['next.xml', 'last.xml']) {
      const part = result.entries.find((e) => e.name === name);
      eq(part.state, 'ok', name);
      assert(bytesEqual(part.data, xml), `${name} bytes`);
    }
  }
});

test('data descriptors: the same loss without a central directory is found from the descriptor', () => {
  const xml = new TextEncoder().encode('<r>' + words(2, 3000) + '</r>');
  const entries = [['big.bin', randomBytes(3, 200000)], ['next.xml', xml]];
  const { broken, directoryAt } = droppedBlock(entries, 2);
  const result = recoverEntries(broken.slice(0, directoryAt));
  const big = result.entries.find((e) => e.name === 'big.bin');
  assert(big.state !== 'ok', `state ${big.state}`);
  eq(result.entries.find((e) => e.name === 'next.xml').state, 'ok');
});

test('data descriptors: a descriptor that lost a byte does not turn an intact entry into a CRC failure', () => {
  const xml = new TextEncoder().encode('<r>' + words(2, 3000) + '</r>');
  const entries = [['one.xml', xml], ['big.bin', randomBytes(3, 50000)], ['two.xml', xml]];
  for (const lostAt of [0, 2, 4, 6, 9, 13, 15]) {
    const built = descriptorArchive(entries, 20000);
    const hit = built.placed[1];
    const at = hit.start + hit.size + lostAt;
    const broken = concat([built.bytes.subarray(0, at), built.bytes.subarray(at + 1)]);
    const strict = strictRead(broken, 0);
    for (const hints of [[], strict.entries]) {
      const result = recoverEntries(broken, hints);
      for (const [name, data] of entries) {
        const part = result.entries.find((e) => e.name === name);
        eq(part.state, 'ok', `${name} with descriptor byte ${lostAt} gone, ${hints.length} hints`);
        assert(bytesEqual(part.data, data), `${name} bytes with descriptor byte ${lostAt} gone`);
      }
    }
  }
});

test('data descriptors: an undamaged archive written with descriptors stays ok, with and without the directory', () => {
  const xml = new TextEncoder().encode('<r>' + words(2, 3000) + '</r>');
  const entries = [['big.bin', randomBytes(3, 200000)], ['next.xml', xml]];
  const { archive, directoryAt } = droppedBlock(entries, 1);
  const strict = strictRead(archive, 0);
  eq(strict.intact, true);
  sameParts(recoverEntries(archive, strict.entries).entries, entries);
  sameParts(recoverEntries(archive.slice(0, directoryAt + 20005)).entries, entries);
});

test('names: backslashes, leading slash and dot segments are normalised; dot-dot is rejected', () => {
  eq(normalizeName('word\\media\\image1.png'), 'word/media/image1.png');
  eq(normalizeName('/word/document.xml'), 'word/document.xml');
  eq(normalizeName('./word/./document.xml'), 'word/document.xml');
  eq(normalizeName('../evil.xml'), null);
  eq(normalizeName('word/../../evil.xml'), null);
  eq(normalizeName('word/'), 'word/');
  eq(normalizeName('docProps/c\u0000ppt/pr'), null);
  eq(normalizeName('word/doc\u001fument.xml'), null);
  eq(normalizeName('word/my notes.xml'), 'word/my notes.xml');
});

test('a control character in a directory name is damage: the entry is dropped and recovery still finds the local copy', () => {
  const bytes = docx();
  const needle = new TextEncoder().encode('word/document.xml');
  let at = -1;
  for (let i = bytes.length - 46; i >= 0 && at < 0; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2 && needle.every((b, k) => bytes[i + 46 + k] === b)) at = i + 46;
  }
  assert(at > 0, 'central name found');
  const broken = bytes.slice();
  broken[at + 4] = 0x01;
  const read = strictRead(broken, 0);
  assert(!read.intact, 'strict should fail');
  assert(read.errors.includes('BAD_NAME'), `errors: ${read.errors}`);
  eq(read.dropped.length, 1);
  const recovered = recoverEntries(broken, read.entries);
  const merged = mergeEntries(read.entries, recovered.entries);
  const document = merged.find((e) => e.name === 'word/document.xml');
  assert(document && document.state === 'ok', 'document.xml recovered from its local header');
});

test('merge: ok beats crcMismatch beats partial, an ok central copy keeps a tie', () => {
  const a = { name: 'x', state: 'partial', data: new Uint8Array(5) };
  const b = { name: 'X', state: 'ok', data: new Uint8Array(3) };
  const c = { name: 'y', state: 'ok', data: new Uint8Array(1) };
  const d = { name: 'y', state: 'ok', data: new Uint8Array(2) };
  const merged = mergeEntries([a, c], [b, d]);
  eq(merged.length, 2);
  eq(merged[0].state, 'ok');
  eq(merged[1].data.length, 1);
});

test('writeZip: Content_Types first, then root rels, then original order; reads back strictly', () => {
  const parts = unpack(docx()).reverse().map(([name, data]) => ({ name, data, mtime: new Date(2026, 1, 3) }));
  const bytes = writeZip(parts);
  const read = strictRead(bytes, 0);
  assert(read.intact, 'intact');
  eq(read.entries[0].name, '[Content_Types].xml');
  eq(read.entries[1].name, '_rels/.rels');
  const png = localEntry(bytes, 'word/media/image1.png');
  eq(png.csize, png.usize);
});
