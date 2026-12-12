import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCfb, CFB_CODES } from '../js/core/cfb/read.js';
import { identify } from '../js/core/identify.js';
import { buildCfb, patternBytes } from './support/reach/cfb-build.mjs';
import { ERROR_PAGE } from '../tools/damage.mjs';

const ITEMS = [
  { path: 'WordDocument', data: patternBytes(9000, 1) },
  { path: '1Table', data: patternBytes(5000, 2) },
  { path: '\u0005SummaryInformation', data: patternBytes(400, 3) },
  { path: 'ObjectPool/_123/\u0001Ole', data: patternBytes(20, 4) },
  { path: 'ObjectPool/_123/CONTENTS', data: patternBytes(70000, 5) },
  { path: 'Data', data: patternBytes(6000, 6) }
];

const LAYOUTS = [['v3', {}], ['v4', { version: 4 }], ['FAT at the end', { fatAtEnd: true }], ['scattered v3', { scatter: 7 }], ['scattered v4', { version: 4, scatter: 9 }], ['directory last', { directoryLast: true, fatAtEnd: true }]];
const html = new TextEncoder().encode(ERROR_PAGE);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const joined = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const codes = (cfb) => cfb.findings.map((f) => f.code);

for (const [label, options] of LAYOUTS) {
  test(`cfb prefix: a ${label} file behind an error page reads like the file itself`, () => {
    const { bytes } = buildCfb(ITEMS, options);
    const cfb = readCfb(joined(html, bytes));
    assert.equal(cfb.ok, true);
    assert.deepEqual(codes(cfb), ['CFB_PREFIX_DATA']);
    assert.equal(cfb.findings[0].detail, String(html.length));
    for (const item of ITEMS) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
  });

  test(`cfb head: a ${label} file with the first 512 bytes replaced gives back every stream`, () => {
    const { bytes } = buildCfb(ITEMS, options);
    const hurt = bytes.slice();
    hurt.set(patternBytes(512, 77), 0);
    const cfb = readCfb(hurt);
    assert.equal(cfb.ok, true);
    assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
    for (const f of cfb.findings) assert.ok(CFB_CODES.includes(f.code), f.code);
    for (const item of ITEMS) {
      const got = cfb.read(item.path);
      assert.ok(got && same(got.bytes, item.data), item.path);
    }
  });
}

test('cfb head: with the first 4096 bytes replaced the streams that were not there still read exactly', () => {
  const { bytes } = buildCfb(ITEMS, { fatAtEnd: true, directoryLast: true });
  const hurt = bytes.slice();
  hurt.set(patternBytes(4096, 5), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS.filter((i) => i.path !== 'WordDocument')) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
  const word = cfb.read('WordDocument').bytes;
  assert.ok(same(word.subarray(4096 - 512), ITEMS[0].data.subarray(4096 - 512)), 'the rest of the first stream');
});

test('cfb head: a lost FAT is replaced by contiguous chains and the guess is reported', () => {
  const { bytes } = buildCfb(ITEMS, { directoryLast: true });
  const hurt = bytes.slice();
  hurt.set(patternBytes(4096, 11), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  assert.ok(codes(cfb).includes('CFB_CHAIN_GUESSED'));
  assert.ok(same(cfb.read('ObjectPool/_123/CONTENTS').bytes, ITEMS[4].data));
});

test('cfb head: a stale FAT sector in front of the real one is not taken for it', () => {
  const { bytes, map } = buildCfb(ITEMS, { fatAtEnd: true, directoryLast: true });
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 31), 0);
  const stale = new DataView(hurt.buffer, 512, 512);
  for (let i = 0; i < 128; i++) stale.setUint32(i * 4, 0xffffffff, true);
  stale.setUint32(0, 0xfffffffd, true);
  stale.setUint32(4, 0xfffffffe, true);
  assert.ok(!map.fatSids.includes(0));
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS.filter((i) => i.path !== 'WordDocument')) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
});

test('cfb head: a root-like entry with no name inside stream data is not taken for the root', () => {
  const { bytes } = buildCfb(ITEMS, { directoryLast: true, fatAtEnd: true });
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 41), 0);
  hurt.fill(0, 512, 512 + 128);
  const view = new DataView(hurt.buffer, 512, 128);
  hurt[512 + 66] = 5;
  view.setUint32(68, 0xffffffff, true);
  view.setUint32(72, 0xffffffff, true);
  view.setUint32(76, 0, true);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  for (const item of ITEMS.filter((i) => i.path !== 'WordDocument')) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
});

test('cfb head: a file that is not a compound file is still not one', () => {
  const noise = patternBytes(20000, 3);
  const cfb = readCfb(noise);
  assert.equal(cfb.ok, false);
  assert.ok(!codes(cfb).includes('CFB_HEADER_REBUILT'));
  assert.ok(!codes(readCfb(new Uint8Array(900))).includes('CFB_HEADER_REBUILT'));
});

test('cfb prefix: a signature inside a stream is not taken for the start of the file', () => {
  const inner = buildCfb([{ path: 'Inner', data: patternBytes(5000, 8) }]).bytes;
  const { bytes } = buildCfb([{ path: 'Holder', data: inner }, { path: 'Other', data: patternBytes(300, 9) }]);
  const damaged = bytes.slice();
  damaged[28] = 0;
  damaged[29] = 0;
  const cfb = readCfb(damaged);
  assert.ok(!codes(cfb).includes('CFB_PREFIX_DATA'));
  assert.ok(same(cfb.read('Holder').bytes, inner));
});

test('identify: a compound file behind an error page, or without its header, is still one', () => {
  const items = [{ path: 'WordDocument', data: patternBytes(5000, 1) }, { path: '1Table', data: patternBytes(5000, 2) }];
  const { bytes } = buildCfb(items, {});
  const behind = identify(joined(html, bytes));
  assert.equal(behind.kind, 'LEGACY_DOC');
  assert.equal(behind.prefix, html.length);
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 4), 0);
  const headless = identify(hurt);
  assert.equal(headless.kind, 'LEGACY_DOC');
  assert.equal(headless.headerLost, true);
  const sheet = buildCfb([{ path: 'Workbook', data: patternBytes(5000, 1) }], {}).bytes.slice();
  sheet.set(patternBytes(512, 4), 0);
  assert.equal(identify(sheet).kind, 'LEGACY_XLS');
});

test('identify: a stored compound file inside a stream is not the start of the file when the header is lost', () => {
  const signature = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const stream = patternBytes(9000, 1);
  stream.set(signature, 1000);
  const { bytes } = buildCfb([{ path: 'PowerPoint Document', data: stream }, { path: 'Current User', data: patternBytes(60, 2) }], {});
  assert.equal(bytes.length % 512, 0);
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 4), 0);
  const found = identify(hurt);
  assert.equal(found.headerLost, true);
  assert.equal(found.prefix, undefined);
  const behind = identify(joined(html, bytes));
  assert.equal(behind.prefix, html.length);
  assert.equal(behind.headerLost, undefined);
});

test('identify: files that merely mention a compound file are not taken for one', () => {
  const { bytes } = buildCfb([{ path: 'WordDocument', data: patternBytes(5000, 1) }], {});
  const page = new TextEncoder().encode(`<html><body>${'x'.repeat(40)}</body></html>`);
  assert.equal(identify(page).kind, 'HTML');
  const zip = joined(new Uint8Array([0x50, 0x4b, 3, 4]), patternBytes(100, 2), bytes);
  assert.equal(identify(zip).kind, 'ZIP');
  assert.equal(identify(patternBytes(70000, 12)).kind, 'UNKNOWN');
});

const filetime = (iso) => BigInt(Date.parse(iso) + 11644473600000) * 10000n;

function withStaleSave(items, saved) {
  const { bytes, map } = buildCfb(items, { fatAtEnd: true, directoryLast: true });
  const sectors = bytes.length / 512 - 1;
  const out = new Uint8Array(bytes.length + 3 * 512);
  out.set(bytes);
  const at = (sid) => 512 + sid * 512;
  const view = new DataView(out.buffer);
  const [staleDir, staleFirst, staleSecond] = [sectors, sectors + 1, sectors + 2];
  view.setBigUint64(at(map.dir[0]) + 108, filetime(saved.current), true);
  out.copyWithin(at(staleDir), at(map.dir[0]), at(map.dir[0]) + 512);
  view.setBigUint64(at(staleDir) + 108, filetime(saved.old), true);
  view.setUint32(at(staleDir) + 128 + 120, saved.oldSize, true);
  out.copyWithin(at(staleFirst), at(map.fatSids[0]), at(map.fatSids[0]) + 512);
  out.copyWithin(at(staleSecond), at(map.fatSids[1]), at(map.fatSids[1]) + 512);
  const slot = (sid) => at(staleSecond) + (sid % 128) * 4;
  for (const sid of [...map.dir, ...map.fatSids]) view.setUint32(slot(sid), 0xffffffff, true);
  view.setUint32(slot(staleDir), 0xfffffffe, true);
  view.setUint32(slot(staleFirst), 0xfffffffd, true);
  view.setUint32(slot(staleSecond), 0xfffffffd, true);
  for (let i = (staleSecond % 128) + 1; i < 128; i++) view.setUint32(at(staleSecond) + i * 4, 0xfffffffe, true);
  return { bytes: out, map };
}

test('cfb head: when two saves of the directory are in the file the one with the latest modification time is read', () => {
  const { bytes, map } = withStaleSave(ITEMS, { current: '2003-06-26T12:19:50Z', old: '2003-06-26T12:10:12Z', oldSize: 8000 });
  assert.ok(map.dir.length >= 1);
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 53), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS) {
    const got = cfb.read(item.path);
    assert.ok(got && same(got.bytes, item.data), item.path);
  }
});

test('cfb head: two saves of the directory are told apart by time when the root entry has another name', () => {
  const { bytes, map } = withStaleSave(ITEMS, { current: '2003-06-26T12:19:50Z', old: '2003-06-26T12:10:12Z', oldSize: 8000 });
  const staleDir = (bytes.length - 3 * 512) / 512 - 1;
  const view = new DataView(bytes.buffer);
  for (const sid of [map.dir[0], staleDir]) {
    const at = 512 + sid * 512;
    view.setUint16(at, 0x52, true);
    for (let i = 2; i < 64; i += 2) view.setUint16(at + i, 0, true);
    view.setUint16(at + 64, 2, true);
  }
  const hurt = bytes.slice();
  hurt.set(patternBytes(512, 59), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS) {
    const got = cfb.read(item.path);
    assert.ok(got && same(got.bytes, item.data), item.path);
  }
});

test('cfb head: of two mini FAT sectors the one the small streams of the directory fit is read', () => {
  const { bytes, map } = buildCfb(ITEMS, { fatAtEnd: true, directoryLast: true });
  const out = new Uint8Array(bytes.length + 512);
  out.set(bytes);
  const at = (sid) => 512 + sid * 512;
  const first = map.miniFat[0];
  const second = bytes.length / 512 - 1;
  out.copyWithin(at(second), at(first), at(first) + 512);
  const view = new DataView(out.buffer);
  view.setUint32(at(first), 2, true);
  out.set(patternBytes(512, 61), 0);
  const cfb = readCfb(out);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS) {
    const got = cfb.read(item.path);
    assert.ok(got && same(got.bytes, item.data), item.path);
  }
});

test('cfb head: of two FAT sectors for the last range the one that closes the chains of the directory is read', () => {
  const { bytes, map } = buildCfb(ITEMS);
  const sectors = bytes.length / 512 - 1;
  const out = new Uint8Array(bytes.length + 512);
  out.set(bytes);
  const at = (sid) => 512 + sid * 512;
  const view = new DataView(out.buffer);
  const last = map.fatSids[1];
  assert.equal(Math.floor(sectors / 128), 1);
  assert.notEqual(view.getUint32(at(last), true), 0xffffffff);
  view.setUint32(at(map.fatSids[0]) + 4, 0xffffffff, true);
  out.copyWithin(at(sectors), at(last), at(last) + 512);
  view.setUint32(at(sectors), 0xfffffffe, true);
  view.setUint32(at(sectors) + (sectors % 128) * 4, 0xfffffffd, true);
  out.set(patternBytes(512, 67), 0);
  const cfb = readCfb(out);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_HEADER_REBUILT'));
  for (const item of ITEMS) {
    const got = cfb.read(item.path);
    assert.ok(got && same(got.bytes, item.data), item.path);
  }
});

test('cfb head: a reserved value inside a FAT sector does not stop it from being taken for one', () => {
  const small = ITEMS.filter((i) => i.path !== 'ObjectPool/_123/CONTENTS');
  const { bytes, map } = buildCfb(small);
  assert.equal(map.fatSids.length, 1);
  const hurt = bytes.slice();
  new DataView(hurt.buffer).setUint32(512 + map.fatSids[0] * 512 + 127 * 4, 0xfffffffb, true);
  hurt.set(patternBytes(512, 37), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(!codes(cfb).includes('CFB_FAT_MISSING'));
  for (const item of small) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
});


test('cfb head: values past the end of the file in the unused part of a FAT sector do not stop it from being taken for one', () => {
  const small = ITEMS.filter((i) => i.path !== 'ObjectPool/_123/CONTENTS');
  const { bytes, map } = buildCfb(small);
  assert.equal(map.fatSids.length, 1);
  const hurt = bytes.slice();
  const view = new DataView(hurt.buffer);
  const at = 512 + map.fatSids[0] * 512;
  for (const [entry, value] of [[100, 0xffffeeff], [110, 0x01000005], [120, 0xfeff0001]]) view.setUint32(at + entry * 4, value, true);
  hurt.set(patternBytes(512, 41), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(!codes(cfb).includes('CFB_FAT_MISSING'));
  for (const item of small) assert.ok(same(cfb.read(item.path).bytes, item.data), item.path);
});

test('cfb head: a value past the end of the file between used entries still rules a sector out', () => {
  const small = ITEMS.filter((i) => i.path !== 'ObjectPool/_123/CONTENTS');
  const { bytes, map } = buildCfb(small);
  const hurt = bytes.slice();
  const view = new DataView(hurt.buffer);
  const at = 512 + map.fatSids[0] * 512;
  view.setUint32(at + 6 * 4, 0xffffeeff, true);
  hurt.set(patternBytes(512, 43), 0);
  const cfb = readCfb(hurt);
  assert.equal(cfb.ok, true);
  assert.ok(codes(cfb).includes('CFB_FAT_MISSING'));
  assert.ok(codes(cfb).includes('CFB_CHAIN_GUESSED'));
});
