import test from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { buildZip, extraField, wordParts } from './support/zip-variants.mjs';

const stamp = Uint8Array.of(1, 0x80, 0x1a, 0x5f, 0x4b);
const owner = Uint8Array.of(1, 4, 0xe8, 3, 0, 0, 4, 0xe8, 3, 0, 0);

function parts(map = (entry) => entry) {
  return wordParts().map(([name, data]) => map({ name, data }));
}

async function run(bytes) {
  return runPipeline({ name: 'variant.docx', size: bytes.length, buffer: bytes.slice().buffer }, nodeEnv);
}

const VARIANTS = {
  'plain deflate': () => buildZip(parts()),
  'every part stored': () => buildZip(parts((entry) => ({ ...entry, method: 0 }))),
  'an archive comment': () => buildZip(parts(), { comment: 'Created by a test producer' }),
  'a comment on each entry': () => buildZip(parts((entry) => ({ ...entry, comment: 'part' }))),
  'directory entries before their files': () =>
    buildZip([{ name: '_rels/', dir: true }, { name: 'word/', dir: true }, { name: 'word/_rels/', dir: true }, ...parts()]),
  'extra fields that differ between the local header and the directory': () =>
    buildZip(parts((entry) => ({ ...entry, localExtra: extraField(0x5455, stamp), centralExtra: extraField(0x7875, owner) }))),
  'the UTF-8 name flag on plain names': () => buildZip(parts((entry) => ({ ...entry, utf8: true }))),
  'a zeroed date and time': () => buildZip(parts(), { time: 0, date: 0 }),
  'a data descriptor with its signature': () => buildZip(parts((entry) => ({ ...entry, descriptor: true }))),
  'a data descriptor without its signature': () => buildZip(parts((entry) => ({ ...entry, descriptor: 'bare' }))),
  'zip64 sizes in the extra field of every entry': () => buildZip(parts((entry) => ({ ...entry, zip64: true }))),
  'zip64 end of directory records on a small archive': () => buildZip(parts(), { zip64End: true }),
  'zip64 end records and zip64 entries together': () => buildZip(parts((entry) => ({ ...entry, zip64: true })), { zip64End: true }),
  'parts in reverse order': () => buildZip(parts().reverse()),
  'a Unix host in the directory': () => buildZip(parts(), { madeBy: 0x031e })
};

for (const [name, make] of Object.entries(VARIANTS)) {
  test(`healthy variant: ${name} is left alone`, async () => {
    const result = await run(make());
    assert.equal(result.outcome, 'noProblems', `${result.outcome}: ${JSON.stringify((result.findings || []).slice(0, 3).map((f) => f.code))}`);
  });
}

test('control: a flipped byte in a stored part of the same archive is not left alone', async () => {
  const bytes = buildZip(parts((entry) => ({ ...entry, method: 0 })));
  const at = Buffer.from(bytes).indexOf('Seam keeps healthy files');
  assert.ok(at > 0);
  bytes[at] ^= 0x20;
  const result = await run(bytes);
  assert.notEqual(result.outcome, 'noProblems');
});
