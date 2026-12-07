import { test, assert, eq, env } from './harness.js';
import { docx, xlsx, pptx, FORMATS } from './fixtures.js';
import { CORRUPTORS } from './corrupt.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyPackage } from '../js/core/verify.js';
import { OFFER_ROLES } from '../js/core/ladder.js';

const BUILD = { docx, xlsx, pptx };

async function run(name, bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer }, env);
}

for (const fmt of ['docx', 'xlsx', 'pptx']) {
  const ext = FORMATS[fmt].ext;
  const original = BUILD[fmt]();
  const cut = CORRUPTORS.find((c) => c.id === 'C7');
  const flipped = CORRUPTORS.find((c) => c.id === 'C6');

  test(`ladder ${fmt}: a partial result offers a second, clean file`, async () => {
    const result = await run(`File.${ext}`, cut.apply(original, fmt));
    eq(result.outcome, 'partial');
    assert(result.output && result.extraOutput, 'both files');
    assert(result.extraOutput.bytes.length > 0, 'second file has content');
    assert(/\(salvaged text\)\.(docx|xlsx)$/.test(result.extraOutput.name), `name ${result.extraOutput.name}`);
    eq(result.offers.output, 'mostComplete');
    eq(result.offers.extraOutput, 'mostLikelyToOpen');
    assert(result.offers === OFFER_ROLES, 'roles are the shared constant');
    const extraKey = result.extraOutput.name.endsWith('.xlsx') ? 'xlsx' : 'docx';
    const verdict = await verifyPackage(result.extraOutput.bytes, env, { key: extraKey, ext: extraKey });
    assert(verdict.ok, 'second file verifies');
  });

  test(`ladder ${fmt}: the second file is stable when Seam checks it again`, async () => {
    const result = await run(`File.${ext}`, cut.apply(original, fmt));
    const again = await run(result.extraOutput.name, result.extraOutput.bytes);
    eq(again.outcome, 'noProblems');
  });

  test(`ladder ${fmt}: a repaired result offers nothing extra`, async () => {
    const result = await run(`File.${ext}`, flipped.apply(original, fmt));
    eq(result.outcome, 'repaired');
    eq(result.offers, null);
    assert(result.extraOutput === null || fmt === 'pptx', 'no second file');
  });

  test(`ladder ${fmt}: a healthy file offers nothing`, async () => {
    const result = await run(`File.${ext}`, original);
    eq(result.outcome, 'noProblems');
    assert(!result.offers, 'no offers');
  });
}
