import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCfb } from '../js/core/cfb/read.js';
import { legacyIdentity, reachResult } from '../js/core/cfb/route.js';
import { identify } from '../js/core/identify.js';
import { zipSync } from '../vendor/fflate.module.js';
import { buildCfb, patternBytes, entryOffset } from './support/reach/cfb-build.mjs';

const ppt = () => buildCfb([
  { path: 'PowerPoint Document', data: patternBytes(6000, 1) },
  { path: 'Current User', data: patternBytes(60, 2) },
  { path: 'MBD0001/Workbook', data: patternBytes(5000, 3) }
]);

test('cfb route: a slide deck with an embedded workbook is a PPT, not an XLS', async () => {
  const { bytes } = ppt();
  assert.equal(identify(bytes).kind, 'LEGACY_XLS');
  const result = await reachResult(identify(bytes), bytes);
  assert.equal(result.outcome, 'notSupported');
  assert.equal(result.detected.kind, 'LEGACY_PPT');
  assert.equal(result.detected.chip, 'PPT');
});

test('cfb route: stream names are matched without regard to case', async () => {
  const { bytes } = buildCfb([{ path: 'WORDDOCUMENT', data: patternBytes(5000, 1) }, { path: '1TABLE', data: patternBytes(5000, 2) }]);
  assert.equal(identify(bytes).kind, 'CFB_UNKNOWN');
  assert.equal((await reachResult(identify(bytes), bytes)).detected.kind, 'LEGACY_DOC');
});

test('cfb route: a stream cut off from the tree still names the format', async () => {
  const { bytes, map } = buildCfb([{ path: 'Workbook', data: patternBytes(5000, 1) }]);
  new DataView(bytes.buffer).setUint32(entryOffset(map, 0) + 76, 0xffffffff, true);
  const cfb = readCfb(bytes);
  assert.equal(cfb.streams.size, 0);
  assert.equal(legacyIdentity({ kind: 'LEGACY_XLS', ext: '.xls' }, cfb).kind, 'LEGACY_XLS');
});

test('cfb route: an unreadable container keeps what identify said, a clean unknown one is CFB_UNKNOWN', async () => {
  const said = { kind: 'LEGACY_DOC', ext: '.doc' };
  assert.equal(legacyIdentity(said, readCfb(new Uint8Array(600))), said);
  const clean = buildCfb([{ path: 'Contents', data: patternBytes(5000, 1) }]).bytes;
  assert.equal(legacyIdentity(said, readCfb(clean)).kind, 'CFB_UNKNOWN');
});

test('cfb route: only the legacy kinds are routed here', async () => {
  const { bytes } = ppt();
  for (const kind of ['ZIP', 'ENCRYPTED_OOXML', 'UNKNOWN', 'EMPTY', 'PDF']) assert.equal(await reachResult({ kind }, bytes), null);
});

function headlessWorkbook() {
  const data = patternBytes(40000, 7);
  data.set(zipSync({ 'word/document.xml': new TextEncoder().encode('<w:document/>') }), 3000);
  const { bytes, map } = buildCfb([{ path: 'Workbook', data }], { fatAtEnd: true });
  bytes.set(patternBytes((map.dir[map.dir.length - 1] + 2) * 512, 8), 0);
  return { bytes, fat: (map.fatSids[0] + 1) * 512 };
}

test('cfb route: a compound file that lost its header and directory is not taken for the ZIP embedded in it', async () => {
  const { bytes } = headlessWorkbook();
  assert.deepEqual(identify(bytes), { kind: 'CFB_UNKNOWN', headerLost: true });
  const result = await reachResult(identify(bytes), bytes);
  assert.equal(result.outcome, 'notSupported');
  assert.equal(result.output, null);
});

test('cfb route: without a surviving allocation table the embedded ZIP is still read', () => {
  const { bytes, fat } = headlessWorkbook();
  bytes.fill(0, fat, fat + 512);
  assert.equal(identify(bytes).kind, 'ZIP');
});

test('cfb route: only a length of whole sectors is taken for a compound file without a directory', () => {
  const { bytes } = headlessWorkbook();
  const longer = new Uint8Array(bytes.length + 1);
  longer.set(bytes);
  assert.equal(identify(longer).kind, 'ZIP');
});

test('cfb route: a file that ends as a ZIP stays a ZIP, whatever sectors it holds', () => {
  const bytes = patternBytes(8192, 9);
  bytes.set([0x50, 0x4b, 0x03, 0x04], 600);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 128; i++) view.setUint32(1024 + i * 4, i + 1, true);
  assert.equal(identify(bytes).kind, 'CFB_UNKNOWN');
  bytes.fill(0, bytes.length - 22);
  bytes.set([0x50, 0x4b, 0x05, 0x06], bytes.length - 22);
  assert.equal(identify(bytes).kind, 'ZIP');
});
