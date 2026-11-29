import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCfb, CFB_CODES } from '../js/core/cfb/read.js';
import { buildCfb, patternBytes, entryOffset, fatEntryOffset, sectorOffset } from './support/reach/cfb-build.mjs';
import { damage, KINDS } from '../tools/damage.mjs';

const ITEMS = [
  { path: 'WordDocument', data: patternBytes(9000, 1) },
  { path: '1Table', data: patternBytes(5000, 2) },
  { path: '\u0005SummaryInformation', data: patternBytes(400, 3) },
  { path: 'ObjectPool/_123/\u0001Ole', data: patternBytes(20, 4) },
  { path: 'ObjectPool/_123/CONTENTS', data: patternBytes(70000, 5) },
  { path: 'Data', data: new Uint8Array(0) },
  { path: 'Empty', storage: true }
];

const codes = (cfb) => cfb.findings.map((f) => f.code);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function checkInvariants(cfb, length) {
  assert.equal(typeof cfb.ok, 'boolean');
  for (const f of cfb.findings) assert.ok(CFB_CODES.includes(f.code), f.code);
  for (const entry of [...cfb.entries, ...cfb.orphans]) {
    if (entry.type !== 'stream') continue;
    assert.ok(entry.size <= entry.declaredSize, `${entry.path} size ${entry.size} > ${entry.declaredSize}`);
    assert.ok(entry.size <= 2 * length + 4096, `${entry.path} size ${entry.size} unbounded for ${length}`);
    const got = cfb.read(entry);
    assert.ok(got, entry.path);
    assert.equal(got.bytes.length, entry.size);
    for (const [from, to] of got.holes) {
      assert.ok(from < to && to <= entry.size);
      for (let i = from; i < to; i++) if (got.bytes[i] !== 0) assert.fail(`hole not zero in ${entry.path}`);
    }
    assert.equal(got.complete, entry.size === entry.declaredSize && entry.holes.length === 0);
  }
}

for (const [label, options] of [['v3', {}], ['v4', { version: 4 }], ['scattered v3', { scatter: 7 }], ['FAT at the end', { fatAtEnd: true, scatter: 3 }], ['scattered v4', { version: 4, scatter: 9 }]]) {
  test(`cfb: a healthy ${label} file reads every stream exactly, with no findings`, () => {
    const { bytes } = buildCfb(ITEMS, options);
    const cfb = readCfb(bytes);
    assert.equal(cfb.ok, true);
    assert.deepEqual(cfb.findings, []);
    assert.equal(cfb.version, options.version || 3);
    assert.equal(cfb.sectorSize, options.version === 4 ? 4096 : 512);
    for (const item of ITEMS) {
      if (item.storage) {
        assert.equal(cfb.find(item.path).type, 'storage');
        continue;
      }
      const entry = cfb.streams.get(item.path);
      assert.ok(entry, item.path);
      assert.equal(entry.complete, true);
      assert.equal(entry.mini, item.data.length > 0 && item.data.length < 4096);
      const got = cfb.read(item.path);
      assert.ok(same(got.bytes, item.data), item.path);
      assert.deepEqual(got.holes, []);
    }
    assert.deepEqual([...cfb.streams.keys()].sort(), ITEMS.filter((i) => !i.storage).map((i) => i.path).sort());
    assert.equal(cfb.find('ObjectPool/_123').type, 'storage');
    assert.equal(cfb.entries[0].type, 'root');
    assert.deepEqual(cfb.orphans, []);
  });
}

test('cfb: a file with more than 109 FAT sectors reads through the DIFAT', () => {
  const big = patternBytes(7200000, 9);
  const { bytes, map } = buildCfb([{ path: 'Big', data: big }, { path: 'small', data: patternBytes(100, 1) }]);
  assert.ok(map.difatSids.length >= 1);
  const cfb = readCfb(bytes);
  assert.deepEqual(cfb.findings, []);
  assert.ok(same(cfb.read('Big').bytes, big));
});

test('cfb: find and read are case-insensitive, and the streams map keeps the exact name', () => {
  const { bytes } = buildCfb(ITEMS);
  const cfb = readCfb(bytes);
  assert.equal(cfb.find('worddocument').path, 'WordDocument');
  assert.equal(cfb.find('objectpool/_123/contents').path, 'ObjectPool/_123/CONTENTS');
  assert.ok(cfb.read('1TABLE'));
  assert.equal(cfb.streams.get('worddocument'), undefined);
  assert.equal(cfb.find('nope'), null);
  assert.equal(cfb.read('nope'), null);
  assert.equal(cfb.read('ObjectPool'), null);
  assert.equal(cfb.read(null), null);
  assert.equal(cfb.read({ path: 'WordDocument' }), null);
});

test('cfb: input that is not a compound file gives ok false and findings, never a throw', () => {
  for (const input of [new Uint8Array(0), new Uint8Array(10), new Uint8Array(4096), patternBytes(5000, 3), new TextEncoder().encode('PK\u0003\u0004 not a cfb'), null, undefined, 'text', {}]) {
    const cfb = readCfb(input);
    assert.equal(cfb.ok, false);
    assert.ok(cfb.findings.length > 0);
    assert.equal(cfb.streams.size, 0);
    assert.equal(cfb.read('WordDocument'), null);
    assert.equal(cfb.find('WordDocument'), null);
  }
});

test('cfb: an ArrayBuffer or a subarray view is read like a Uint8Array', () => {
  const { bytes } = buildCfb(ITEMS);
  assert.deepEqual(readCfb(bytes.slice().buffer).findings, []);
  const padded = new Uint8Array(bytes.length + 100);
  padded.set(bytes, 50);
  const cfb = readCfb(padded.subarray(50, 50 + bytes.length));
  assert.deepEqual(cfb.findings, []);
  assert.ok(same(cfb.read('WordDocument').bytes, ITEMS[0].data));
});

test('cfb: a truncated file keeps every stream before the cut and shortens the one that was cut', () => {
  const data = patternBytes(30000, 11);
  const { bytes, map } = buildCfb([{ path: 'A', data: patternBytes(300, 1) }, { path: 'Long', data }]);
  const longSids = map.entries.get('Long').sids;
  const cut = sectorOffset(map, longSids[20]) + 100;
  const cfb = readCfb(bytes.subarray(0, cut));
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_TRUNCATED'));
  assert.ok(codes(cfb).includes('CFB_STREAM_SHORT'));
  const entry = cfb.streams.get('Long');
  assert.equal(entry.complete, false);
  assert.equal(entry.size, 20 * 512 + 100);
  assert.ok(same(cfb.read('Long').bytes, data.subarray(0, entry.size)));
  assert.equal(cfb.streams.get('A').complete, true);
  checkInvariants(cfb, cut);
});

test('cfb: a sector lost in the middle of a stream becomes a hole at the right offset', () => {
  const data = patternBytes(20 * 512, 12);
  const { bytes, map } = buildCfb([{ path: 'EncryptedPackage', data }, { path: 'EncryptionInfo', data: patternBytes(200, 2) }], { fatAtEnd: false });
  const sids = map.entries.get('EncryptedPackage').sids;
  const moved = new Uint8Array(bytes.length + 512);
  moved.set(bytes);
  const target = Math.floor(moved.length / 512) - 1;
  const view = new DataView(moved.buffer);
  view.setUint32(fatEntryOffset(map, sids[4]), target, true);
  view.setUint32(fatEntryOffset(map, target), sids[6], true);
  const cut = moved.subarray(0, (target + 1) * 512);
  const cfb = readCfb(cut);
  const entry = cfb.streams.get('EncryptedPackage');
  assert.deepEqual(entry.holes, [[5 * 512, 6 * 512]]);
  assert.equal(entry.size, 20 * 512);
  assert.equal(entry.complete, false);
  assert.ok(codes(cfb).includes('CFB_STREAM_HOLES'));
  const got = cfb.read('EncryptedPackage');
  assert.ok(same(got.bytes.subarray(0, 5 * 512), data.subarray(0, 5 * 512)));
  assert.ok(same(got.bytes.subarray(6 * 512), data.subarray(6 * 512)));
  assert.equal(cfb.streams.get('EncryptionInfo').complete, true);
});

test('cfb: holes never make a stream larger than twice the bytes the file holds for it', () => {
  const data = patternBytes(40 * 512, 13);
  const { bytes, map } = buildCfb([{ path: 'S', data }]);
  const sids = map.entries.get('S').sids;
  const view = new DataView(bytes.buffer);
  const far = 3000;
  view.setUint32(fatEntryOffset(map, sids[0]), far, true);
  for (let i = 0; i < 38; i++) view.setUint32(fatEntryOffset(map, far + i), i === 37 ? sids[1] : far + i + 1, true);
  const cfb = readCfb(bytes);
  const entry = cfb.streams.get('S');
  assert.ok(entry.size <= 2 * 40 * 512);
  checkInvariants(cfb, bytes.length);
});

test('cfb: a loop in a FAT chain ends the stream and is reported', () => {
  const data = patternBytes(10 * 512, 14);
  const { bytes, map } = buildCfb([{ path: 'S', data }, { path: 'T', data: patternBytes(5000, 1) }]);
  const sids = map.entries.get('S').sids;
  new DataView(bytes.buffer).setUint32(fatEntryOffset(map, sids[3]), sids[1], true);
  const cfb = readCfb(bytes);
  assert.ok(codes(cfb).includes('CFB_CHAIN_LOOP'));
  assert.equal(cfb.streams.get('S').size, 4 * 512);
  assert.ok(same(cfb.read('S').bytes, data.subarray(0, 4 * 512)));
  assert.equal(cfb.streams.get('T').complete, true);
});

test('cfb: two chains that share a sector are reported', () => {
  const { bytes, map } = buildCfb([{ path: 'S', data: patternBytes(10 * 512, 1) }, { path: 'T', data: patternBytes(10 * 512, 2) }]);
  const s = map.entries.get('S').sids;
  const t = map.entries.get('T').sids;
  new DataView(bytes.buffer).setUint32(fatEntryOffset(map, t[2]), s[5], true);
  const cfb = readCfb(bytes);
  assert.ok(codes(cfb).includes('CFB_CHAIN_SHARED'));
  checkInvariants(cfb, bytes.length);
});

test('cfb: a bad sector id and an early end of chain are reported per stream', () => {
  const { bytes, map } = buildCfb([{ path: 'S', data: patternBytes(10 * 512, 1) }, { path: 'T', data: patternBytes(10 * 512, 2) }]);
  const view = new DataView(bytes.buffer);
  view.setUint32(fatEntryOffset(map, map.entries.get('S').sids[2]), 0x7fffffff, true);
  view.setUint32(fatEntryOffset(map, map.entries.get('T').sids[6]), 0xfffffffe, true);
  const cfb = readCfb(bytes);
  const found = cfb.findings.map((f) => `${f.code} ${f.path}`);
  assert.ok(found.includes('CFB_CHAIN_BAD S'));
  assert.ok(found.includes('CFB_STREAM_SHORT T'));
  assert.equal(cfb.streams.get('S').size, 3 * 512);
  assert.equal(cfb.streams.get('T').size, 7 * 512);
});

test('cfb: a declared size far larger than the file allocates only what the file holds', () => {
  const { bytes, map } = buildCfb([{ path: 'S', data: patternBytes(8192, 1) }], { version: 4 });
  const at = entryOffset(map, map.entries.get('S').sid);
  const view = new DataView(bytes.buffer);
  view.setUint32(at + 120, 0xffffffff, true);
  view.setUint32(at + 124, 0x0000ffff, true);
  const cfb = readCfb(bytes);
  assert.ok(codes(cfb).includes('CFB_SIZE_TOO_LARGE'));
  assert.ok(cfb.streams.get('S').size <= bytes.length);
  checkInvariants(cfb, bytes.length);
});

test('cfb: version 3 ignores the high 32 bits of a stream size, as MS-CFB recommends', () => {
  const data = patternBytes(6000, 2);
  const { bytes, map } = buildCfb([{ path: 'S', data }]);
  new DataView(bytes.buffer).setUint32(entryOffset(map, map.entries.get('S').sid) + 124, 7, true);
  const cfb = readCfb(bytes);
  assert.deepEqual(cfb.findings, []);
  assert.ok(same(cfb.read('S').bytes, data));
});

test('cfb: a loop in the directory tree is reported and every entry is listed once', () => {
  const { bytes, map } = buildCfb(ITEMS);
  const root = entryOffset(map, 0);
  const child = new DataView(bytes.buffer).getUint32(root + 76, true);
  new DataView(bytes.buffer).setUint32(entryOffset(map, child) + 68, child, true);
  const cfb = readCfb(bytes);
  assert.ok(codes(cfb).includes('CFB_DIR_LOOP'));
  const paths = cfb.entries.map((e) => e.path);
  assert.equal(new Set(paths).size, paths.length);
  checkInvariants(cfb, bytes.length);
});

test('cfb: a stream cut off from the tree is offered as an orphan, not in streams', () => {
  const data = patternBytes(6000, 3);
  const { bytes, map } = buildCfb([{ path: 'A', data: patternBytes(5000, 1) }, { path: 'B', data }]);
  const view = new DataView(bytes.buffer);
  const rootChild = view.getUint32(entryOffset(map, 0) + 76, true);
  const sidB = map.entries.get('B').sid;
  const keep = rootChild === sidB ? map.entries.get('A').sid : rootChild;
  for (const field of [68, 72]) view.setUint32(entryOffset(map, keep) + field, 0xffffffff, true);
  view.setUint32(entryOffset(map, 0) + 76, keep, true);
  const cfb = readCfb(bytes);
  assert.equal(cfb.streams.has('B'), false);
  assert.ok(codes(cfb).includes('CFB_DIR_ORPHAN'));
  const orphan = cfb.orphans.find((o) => o.name === 'B');
  assert.ok(orphan);
  assert.ok(same(cfb.read(orphan).bytes, data));
});

test('cfb: a header pointing at the wrong directory sector is recovered by finding the root entry', () => {
  const { bytes } = buildCfb(ITEMS, { scatter: 5 });
  new DataView(bytes.buffer).setUint32(48, 0xfffffffe, true);
  const cfb = readCfb(bytes);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_FIELD'));
  assert.ok(same(cfb.read('WordDocument').bytes, ITEMS[0].data));
});

test('cfb: bad header fields fall back to the defaults for the version', () => {
  const { bytes } = buildCfb(ITEMS);
  const view = new DataView(bytes.buffer);
  view.setUint16(30, 77, true);
  view.setUint16(32, 9, true);
  view.setUint32(56, 1, true);
  const cfb = readCfb(bytes);
  assert.equal(cfb.ok, true);
  assert.equal(cfb.sectorSize, 512);
  assert.deepEqual(cfb.findings.filter((f) => f.code === 'CFB_HEADER_FIELD').map((f) => f.detail).sort(), ['miniSectorShift', 'miniStreamCutoff', 'sectorShift']);
  assert.ok(same(cfb.read('1Table').bytes, ITEMS[1].data));
});

test('cfb: a lost mini FAT breaks only the small streams', () => {
  const { bytes, map } = buildCfb(ITEMS);
  for (const sid of map.miniFat) bytes.fill(0xff, sectorOffset(map, sid), sectorOffset(map, sid) + 512);
  const cfb = readCfb(bytes);
  assert.ok(codes(cfb).includes('CFB_CHAIN_BAD') || codes(cfb).includes('CFB_MINI_BROKEN'));
  assert.equal(cfb.streams.get('WordDocument').complete, true);
  assert.ok(same(cfb.read('ObjectPool/_123/CONTENTS').bytes, ITEMS[4].data));
  checkInvariants(cfb, bytes.length);
});

test('cfb: every truncation point of a small file is read without a throw', () => {
  const { bytes } = buildCfb(ITEMS, { scatter: 2 });
  for (let cut = 0; cut <= bytes.length; cut += 97) checkInvariants(readCfb(bytes.subarray(0, cut)), cut);
});

test('cfb: every damage kind on built files never throws and keeps the invariants', () => {
  const fixtures = [buildCfb(ITEMS).bytes, buildCfb(ITEMS, { version: 4, scatter: 4 }).bytes, buildCfb(ITEMS, { fatAtEnd: true, scatter: 8 }).bytes];
  let cases = 0;
  for (const [f, bytes] of fixtures.entries()) {
    for (const kind of KINDS) {
      for (let seed = 1; seed <= 12; seed++) {
        const damaged = damage(bytes, kind, seed * 7919 + f * 31, { other: fixtures[(f + 1) % fixtures.length] });
        const input = damaged instanceof Uint8Array ? damaged : damaged.bytes;
        checkInvariants(readCfb(input), input.length);
        cases++;
      }
    }
  }
  assert.ok(cases >= 400);
});

test('cfb: random bytes written over the header, FAT and directory never throw', () => {
  const { bytes, map } = buildCfb(ITEMS, { scatter: 6 });
  const regions = [[0, 512], ...map.fatSids.map((s) => [sectorOffset(map, s), sectorOffset(map, s) + 512]), ...map.dir.map((s) => [sectorOffset(map, s), sectorOffset(map, s) + 512])];
  const noise = patternBytes(4000 * 8, 99);
  let n = 0;
  for (let round = 0; round < 4000; round++) {
    const copy = bytes.slice();
    for (let k = 0; k < 8; k++) {
      const [a, b] = regions[noise[n++ % noise.length] % regions.length];
      copy[a + ((noise[n++ % noise.length] << 8) | noise[n++ % noise.length]) % (b - a)] = noise[n++ % noise.length];
    }
    checkInvariants(readCfb(copy), copy.length);
  }
});
