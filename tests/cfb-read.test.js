import { test, assert, eq, bytesEqual, env } from './harness.js';
import { readCfb } from '../js/core/cfb/read.js';
import { runPipeline } from '../js/core/pipeline.js';
import { buildCfb, patternBytes, sectorOffset, fatEntryOffset } from './support/reach/cfb-build.mjs';

const ITEMS = [
  { path: 'WordDocument', data: patternBytes(9000, 1) },
  { path: '1Table', data: patternBytes(5000, 2) },
  { path: '\u0005SummaryInformation', data: patternBytes(400, 3) },
  { path: 'ObjectPool/_1/CONTENTS', data: patternBytes(70000, 5) }
];

for (const [label, options] of [['v3', {}], ['v4 scattered', { version: 4, scatter: 9 }]]) {
  test(`cfb: a healthy ${label} file reads every stream exactly`, () => {
    const cfb = readCfb(buildCfb(ITEMS, options).bytes);
    eq(cfb.ok, true);
    eq(cfb.findings.length, 0);
    for (const item of ITEMS) assert(bytesEqual(cfb.read(item.path).bytes, item.data), item.path);
    eq(cfb.find('objectpool/_1/contents').path, 'ObjectPool/_1/CONTENTS');
  });
}

test('cfb: a truncated file shortens the cut stream and keeps the others', () => {
  const data = patternBytes(30000, 11);
  const { bytes, map } = buildCfb([{ path: 'A', data: patternBytes(300, 1) }, { path: 'Long', data }]);
  const cut = sectorOffset(map, map.entries.get('Long').sids[20]) + 100;
  const cfb = readCfb(bytes.subarray(0, cut));
  const entry = cfb.streams.get('Long');
  eq(entry.size, 20 * 512 + 100);
  eq(entry.complete, false);
  assert(bytesEqual(cfb.read('Long').bytes, data.subarray(0, entry.size)));
  eq(cfb.streams.get('A').complete, true);
  assert(cfb.findings.some((f) => f.code === 'CFB_TRUNCATED'));
});

test('cfb: a FAT loop and garbage input never throw', () => {
  const { bytes, map } = buildCfb(ITEMS);
  const sids = map.entries.get('WordDocument').sids;
  new DataView(bytes.buffer).setUint32(fatEntryOffset(map, sids[10]), sids[2], true);
  const cfb = readCfb(bytes);
  assert(cfb.findings.some((f) => f.code === 'CFB_CHAIN_LOOP'));
  eq(cfb.streams.get('WordDocument').size, 11 * 512);
  for (const input of [new Uint8Array(0), patternBytes(3000, 4), bytes.subarray(0, 700)]) eq(typeof readCfb(input).ok, 'boolean');
});

test('cfb: the pipeline names a slide deck with an embedded workbook as PPT', async () => {
  const { bytes } = buildCfb([{ path: 'PowerPoint Document', data: patternBytes(6000, 1) }, { path: 'MBD0001/Workbook', data: patternBytes(5000, 3) }]);
  const result = await runPipeline({ name: 'Deck.ppt', size: bytes.length, buffer: bytes.buffer }, env);
  eq(result.outcome, 'notSupported');
  eq(result.detected.kind, 'LEGACY_PPT');
  assert(result.output === null, 'no output');
});
