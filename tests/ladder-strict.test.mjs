import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8, strToU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { OFFER_STRICT } from '../js/core/ladder.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { pptxEntries as fixtureDeck, xlsxEntries, docxEntries, pack } from './fixtures.js';
import { themeXml } from '../js/core/legacy/pptx.js';

function pptxEntries() {
  return fixtureDeck().map(([name, data]) => (name === 'ppt/theme/theme1.xml' ? [name, themeXml()] : [name, data]));
}

async function run(name, bytes) {
  const copy = bytes.slice();
  return runPipeline({ name, size: copy.length, buffer: copy.buffer }, nodeEnv);
}

function cut(entries, name, fraction) {
  return entries.map(([entry, data]) => {
    if (entry !== name) return [entry, data];
    const text = typeof data === 'string' ? data : strFromU8(data);
    return [entry, strToU8(text.slice(0, Math.floor(text.length * fraction)))];
  });
}

test('a presentation with a damaged layout offers a copy that keeps the slides and renews the layout', async () => {
  const result = await run('Deck.pptx', pack(cut(pptxEntries(), 'ppt/slideLayouts/slideLayout1.xml', 0.8)));
  assert.equal(result.outcome, 'partial');
  assert.deepEqual({ ...result.offers, treated: null }, { ...OFFER_STRICT, treated: null });
  assert.ok(result.offers.treated.length > 0);
  assert.match(result.extraOutput.name, /\(simplified\)\.pptx$/);
  const files = unzipSync(result.extraOutput.bytes);
  assert.match(strFromU8(files['ppt/slideLayouts/slideLayout1.xml']), /Title and Content/);
  assert.match(strFromU8(files['ppt/slides/slide1.xml']), /Slide 1/);
  const again = await run(result.extraOutput.name, result.extraOutput.bytes);
  assert.equal(again.outcome, 'noProblems');
});

test('a damaged master is renewed with its layouts listed under fresh ids', async () => {
  const result = await run('Deck.pptx', pack(cut(pptxEntries(), 'ppt/slideMasters/slideMaster1.xml', 0.8)));
  assert.deepEqual({ ...result.offers, treated: null }, { ...OFFER_STRICT, treated: null });
  assert.ok(result.offers.treated.length > 0);
  const files = unzipSync(result.extraOutput.bytes);
  const master = strFromU8(files['ppt/slideMasters/slideMaster1.xml']);
  const ids = [...master.matchAll(/<p:sldLayoutId id="(\d+)" r:id="(rId\d+)"/g)];
  assert.deepEqual(ids.map((m) => m[2]), ['rId1', 'rId2']);
  const presentation = strFromU8(files['ppt/presentation.xml']);
  const taken = new Set([...presentation.matchAll(/sldMasterId id="(\d+)"/g)].map((m) => m[1]));
  for (const [, id] of ids) {
    assert.ok(!taken.has(id));
    taken.add(id);
  }
  assert.equal(taken.size, 3);
  const again = await run(result.extraOutput.name, result.extraOutput.bytes);
  assert.equal(again.outcome, 'noProblems');
});

test('damage in a slide keeps the plain text copy, because the strict copy would still hold damaged content', async () => {
  const result = await run('Deck.pptx', pack(cut(pptxEntries(), 'ppt/slides/slide2.xml', 0.8)));
  assert.equal(result.outcome, 'partial');
  assert.notEqual(result.offers && result.offers.extra, 'strict');
});

test('damaged styles stay in the plain text route, since the content refers to them', async () => {
  const sheet = await run('Book.xlsx', pack(cut(xlsxEntries(), 'xl/styles.xml', 0.8)));
  assert.notEqual(sheet.offers && sheet.offers.extra, 'strict');
  const word = await run('Doc.docx', pack(cut(docxEntries(), 'word/styles.xml', 0.8)));
  assert.notEqual(word.offers && word.offers.extra, 'strict');
});

test('a healthy presentation is never touched and offers nothing', async () => {
  const result = await run('Deck.pptx', pack(pptxEntries()));
  assert.equal(result.outcome, 'noProblems');
  assert.ok(!result.offers);
});

test('the strict copy leaves the main file as it was', async () => {
  const damaged = pack(cut(pptxEntries(), 'ppt/slideLayouts/slideLayout1.xml', 0.8));
  const result = await run('Deck.pptx', damaged);
  const main = unzipSync(result.output.bytes);
  assert.ok(main['ppt/slideLayouts/slideLayout1.xml']);
  assert.doesNotMatch(strFromU8(main['ppt/slideLayouts/slideLayout1.xml']), /Click to edit Master title style/);
});

test('a package that fails its final check is replaced by the simplified copy, and both findings say so', async () => {
  const bytes = pack(cut(pptxEntries(), 'ppt/slideLayouts/slideLayout1.xml', 0.8));
  const failOnce = { ...nodeEnv, isWellFormed: async (text) => text.length !== 433 && nodeEnv.isWellFormed(text) };
  const copy = bytes.slice();
  const result = await runPipeline({ name: 'Deck.pptx', size: copy.length, buffer: copy.buffer }, failOnce);
  const codes = result.findings.map((f) => f.code);
  assert.equal(result.outcome, 'partial');
  assert.ok(codes.includes('VERIFY_FAILED') && codes.includes('SIDE_SIMPLIFIED'));
  assert.match(result.output.name, /\(simplified\)\.pptx$/);
  assert.ok(result.extraOutput);
  assert.equal((await run(result.output.name, result.output.bytes)).outcome, 'noProblems');
});
