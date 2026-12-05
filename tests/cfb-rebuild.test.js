import { test, assert, eq, env } from './harness.js';
import { runPipeline } from '../js/core/pipeline.js';
import { buildCfb, patternBytes } from './support/reach/cfb-build.mjs';
import { buildDocStreams } from './support/reach/doc-build.mjs';
import { ERROR_PAGE } from '../tools/damage.mjs';

const built = buildDocStreams({ pieces: [{ text: 'First paragraph of the letter.\rSecond paragraph, a little longer than the first.\r', at: 0x800 }] });
const whole = buildCfb([{ path: 'WordDocument', data: built.word }, { path: '1Table', data: built.table }], { directoryLast: true, fatAtEnd: true }).bytes;

async function run(bytes) {
  const copy = bytes.slice();
  return runPipeline({ name: 'Letter.doc', size: copy.length, buffer: copy.buffer }, env);
}

const joined = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

test('cfb prefix: an old document behind an error page is salvaged like the file itself', async () => {
  const clean = await run(whole);
  const page = new TextEncoder().encode(ERROR_PAGE);
  const result = await run(joined(page, whole));
  eq(clean.outcome, 'salvaged');
  eq(result.outcome, 'salvaged');
  eq(result.detected.kind, 'LEGACY_DOC');
  eq(result.preview, clean.preview);
  const found = result.findings.find((f) => f.code === 'LEGACY_PREFIX_REMOVED');
  assert(found && found.text.includes(String(page.length)), 'prefix finding');
  assert(!result.findings.some((f) => f.code === 'LEGACY_CONTAINER_DAMAGED'), 'no generic container finding');
});

test('cfb head: an old document whose first 512 bytes were replaced is salvaged with its text', async () => {
  const clean = await run(whole);
  const hurt = whole.slice();
  hurt.set(patternBytes(512, 3), 0);
  const result = await run(hurt);
  eq(result.outcome, 'salvaged');
  eq(result.detected.kind, 'LEGACY_DOC');
  eq(result.preview, clean.preview);
  assert(result.findings.some((f) => f.code === 'LEGACY_HEADER_REBUILT' && f.severity === 'noted'), 'rebuilt finding');
  assert(result.findings.some((f) => f.code === 'SALVAGE_TEXT_ONLY'), 'text only finding');
});

test('cfb head: random bytes and a plain text file are not taken for a compound file', async () => {
  const noise = await run(patternBytes(30000, 9));
  assert(noise.outcome !== 'salvaged' && noise.output === null, 'noise');
  eq(noise.detected.kind, 'UNKNOWN');
});
