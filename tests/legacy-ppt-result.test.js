import { test, assert, eq, env } from './harness.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { buildCfb } from './support/reach/cfb-build.mjs';
import { build, twoSlides, atom, container, persist, header, chars, slideContainer, textBox } from './support/ppt-build.mjs';

async function run(name, bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer }, env);
}

const deck = (stream) => buildCfb([{ path: 'PowerPoint Document', data: stream }]).bytes;

function parts(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const raw = unzipSync(out);
  return Object.fromEntries(Object.keys(raw).map((name) => [name, strFromU8(raw[name])]));
}

test('legacy ppt: the slide text of an older presentation is copied into a verified pptx', async () => {
  const result = await run('Deck.ppt', deck(twoSlides()));
  eq(result.outcome, 'salvaged');
  eq(result.detected.kind, 'LEGACY_PPT');
  eq(result.detected.chip, 'PPT');
  eq(result.output.name, 'Deck (salvaged text).pptx');
  eq(result.output.mime, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  eq(result.verified, true);
  eq(result.tier, 1);
  assert(result.findings.some((f) => f.code === 'SALVAGE_TEXT_ONLY'), 'text only finding');
  assert(!result.findings.some((f) => f.code.startsWith('PPT_')), 'no reader finding for a clean file');
  const files = parts(result);
  assert(files['ppt/slides/slide1.xml'].includes('First title') && files['ppt/slides/slide1.xml'].includes('Point B'), 'slide 1 text');
  assert(files['ppt/slides/slide2.xml'].includes('Second title') && files['ppt/slides/slide2.xml'].includes('Box on two'), 'slide 2 text');
});

test('legacy ppt: the new pptx is a healthy file when Seam checks it again', async () => {
  const first = await run('Deck.ppt', deck(twoSlides()));
  const second = await run(first.output.name, new Uint8Array(first.output.bytes));
  eq(second.outcome, 'noProblems');
  eq(second.detected.kind, 'pptx');
});

test('legacy ppt: a lost slide link table is reported and the text is still recovered', async () => {
  const stream = build({
    list: [persist(1, 256), header(0), chars('Alpha'), persist(2, 257), header(0), chars('Beta')],
    slides: [slideContainer(textBox(4, 'Box A')), slideContainer(textBox(4, 'Box B'))],
    directory: false
  });
  const result = await run('Deck.ppt', deck(stream));
  eq(result.outcome, 'salvaged');
  assert(result.findings.some((f) => f.code === 'PPT_SLIDES_PAIRED_BY_ORDER' && f.severity === 'noted'), 'pairing finding');
  assert(parts(result)['ppt/slides/slide2.xml'].includes('Box B'), 'second slide box');
});

test('legacy ppt: a presentation without any text is reported as not repaired', async () => {
  const stream = build({ list: [], slides: [slideContainer()] });
  const result = await run('Deck.ppt', deck(stream));
  eq(result.outcome, 'failed');
  eq(result.output, null);
});

test('legacy ppt: a password-protected presentation is detected and not opened', async () => {
  const stream = build({ list: [persist(1, 256), header(0), chars('Secret')], slides: [slideContainer()] });
  const marked = new Uint8Array(stream.length + 16);
  marked.set(stream, 0);
  marked.set(container(12052, [atom(1, new Uint8Array(0))]), stream.length);
  const result = await run('Deck.ppt', deck(marked));
  eq(result.outcome, 'notSupported');
  eq(result.output, null);
  assert(result.sentence.includes('password-protected'), 'sentence');
});

test('legacy ppt: a compound file without a PowerPoint stream is left to the Word path', async () => {
  const result = await run('Old.doc', buildCfb([{ path: 'WordDocument', data: new Uint8Array(600) }]).bytes);
  eq(result.outcome, 'failed');
  eq(result.detected.kind, 'LEGACY_DOC');
});

test('legacy ppt: a cut-off file never throws', async () => {
  const whole = deck(twoSlides());
  for (const share of [0.3, 0.6, 0.9]) {
    const result = await run('Deck.ppt', whole.slice(0, Math.floor(whole.length * share)));
    assert(['salvaged', 'failed', 'notSupported', 'notProcessed'].includes(result.outcome), `outcome ${result.outcome}`);
    assert(!result.findings.some((f) => f.code === 'INTERNAL_ERROR'), 'no internal error');
  }
});

test('legacy ppt: a presentation whose Current User stream carries the encrypted token is detected', async () => {
  const current = new Uint8Array(28);
  current.set([0x00, 0x00, 0xf6, 0x0f, 0x14, 0x00, 0x00, 0x00, 0x14, 0x00, 0x00, 0x00, 0xdf, 0xc4, 0xd1, 0xf3], 0);
  const bytes = buildCfb([{ path: 'Current User', data: current }, { path: 'PowerPoint Document', data: new Uint8Array(900).fill(7) }, { path: 'EncryptedSummary', data: new Uint8Array(80) }]).bytes;
  const result = await run('Locked.ppt', bytes);
  eq(result.outcome, 'notSupported');
  assert(result.findings.some((f) => f.code === 'PPT_ENCRYPTED'), 'finding');
  eq(result.output, null);
});

test('legacy ppt: a dual-format file is read from its PowerPoint 97 copy', async () => {
  const bytes = buildCfb([
    { path: 'PowerPoint Document', data: new Uint8Array(900).fill(3) },
    { path: 'Text_Content', data: new Uint8Array(100) },
    { path: 'PP97_DUALSTORAGE/PowerPoint Document', data: twoSlides() }
  ]).bytes;
  const result = await run('Dual.ppt', bytes);
  eq(result.outcome, 'salvaged');
  assert(parts(result)['ppt/slides/slide1.xml'].includes('First title'), 'text from the 97 copy');
});

test('legacy ppt: a PowerPoint 95 presentation is named as such and not read as garbage', async () => {
  const bytes = buildCfb([
    { path: 'PowerPoint Document', data: new Uint8Array(900).fill(3) },
    { path: 'Text_Content', data: new Uint8Array(100) },
    { path: 'PersistentStorage Directory', data: new Uint8Array(100) }
  ]).bytes;
  const result = await run('Old95.ppt', bytes);
  eq(result.outcome, 'failed');
  assert(result.findings.some((f) => f.code === 'PPT_VERSION_95'), 'finding');
  assert(result.sentence.includes('PowerPoint 95'), 'sentence');
});

test('legacy ppt: a presentation that holds an embedded workbook is read as a presentation', async () => {
  const withWorkbook = buildCfb([
    { path: 'PowerPoint Document', data: twoSlides() },
    { path: 'ObjectPool/_1234/Workbook', data: new Uint8Array(700).fill(7) }
  ]).bytes;
  const result = await run('Deck with chart.ppt', withWorkbook);
  eq(result.outcome, 'salvaged');
  eq(result.detected.kind, 'LEGACY_PPT');
  eq(result.output.name, 'Deck with chart (salvaged text).pptx');
  assert(parts(result)['ppt/slides/slide1.xml'].includes('First title'), 'slide text');
});
