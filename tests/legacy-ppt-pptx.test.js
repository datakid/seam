import { test, assert, eq, env } from './harness.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyPackage } from '../js/core/verify.js';
import { buildPptx } from '../js/core/legacy/pptx.js';

async function run(bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name: 'Built.pptx', size: copyOf.length, buffer: copyOf.buffer }, env);
}

function parts(bytes) {
  const raw = unzipSync(bytes);
  return Object.fromEntries(Object.keys(raw).map((name) => [name, strFromU8(raw[name])]));
}

const SLIDES = [
  { title: 'Quarterly review', paragraphs: ['Revenue grew 12%', 'Costs were flat', 'Headcount: 40'] },
  { paragraphs: ['A slide without a title'] },
  { title: 'Only a title', paragraphs: [] },
  { paragraphs: [] }
];

test('buildPptx: the package passes Seam as a healthy pptx and verifies at tier 2', async () => {
  const bytes = buildPptx(SLIDES);
  const result = await run(bytes);
  eq(result.outcome, 'noProblems');
  eq(result.detected.kind, 'pptx');
  eq(result.output, null);
  const verdict = await verifyPackage(bytes, env, { key: 'pptx', ext: 'pptx' });
  assert(verdict.ok, 'verifies');
});

test('buildPptx: one slide part per slide, listed in order, with title and body placeholders', () => {
  const out = parts(buildPptx(SLIDES));
  const slides = Object.keys(out).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  eq(slides.length, 4);
  assert(/<p:sldId id="256" r:id="rId2"\/><p:sldId id="257" r:id="rId3"\/><p:sldId id="258" r:id="rId4"\/><p:sldId id="259" r:id="rId5"\/>/.test(out['ppt/presentation.xml']), 'slide list');
  assert(out['ppt/slides/slide1.xml'].includes('<p:ph type="title"/>') && out['ppt/slides/slide1.xml'].includes('<p:ph idx="1"/>'), 'both placeholders');
  assert(out['ppt/slides/slide1.xml'].indexOf('Quarterly review') < out['ppt/slides/slide1.xml'].indexOf('Revenue grew 12%'), 'title first');
  assert(!out['ppt/slides/slide2.xml'].includes('type="title"'), 'no title placeholder without a title');
  assert(!out['ppt/slides/slide3.xml'].includes('idx="1"'), 'no body placeholder without paragraphs');
  assert(out['ppt/slides/slide4.xml'].includes('<p:spTree>'), 'a blank slide is still a slide');
});

test('buildPptx: text is escaped and characters XML cannot hold are dropped', () => {
  const out = parts(buildPptx([{ title: 'R&D <plan>', paragraphs: ['a\u0001b', 'lone \uD800 surrogate', 'quote " and \' mark'] }]));
  const slide = out['ppt/slides/slide1.xml'];
  assert(slide.includes('R&amp;D &lt;plan&gt;'), 'escaped');
  assert(slide.includes('<a:t>ab</a:t>'), 'control character dropped');
  assert(slide.includes('<a:t>lone  surrogate</a:t>'), 'lone surrogate dropped');
  assert(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(slide), 'no control characters');
});

test('buildPptx: a line break inside a paragraph becomes a break, an empty paragraph stays', () => {
  const slide = parts(buildPptx([{ paragraphs: ['first\nsecond', '', 'third\u000Bfourth'] }]))['ppt/slides/slide1.xml'];
  eq((slide.match(/<a:br>/g) || []).length, 2);
  assert(slide.includes('<a:p><a:endParaRPr lang="en-US"/></a:p>'), 'empty paragraph kept');
});

test('buildPptx: no slides still gives a valid presentation with one blank slide', async () => {
  for (const input of [[], null, undefined]) {
    const bytes = buildPptx(input);
    const out = parts(bytes);
    eq(Object.keys(out).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length, 1);
    eq((await run(bytes)).outcome, 'noProblems');
  }
});

test('buildPptx: a long deck builds and passes', async () => {
  const slides = Array.from({ length: 120 }, (_, i) => ({ title: `Slide ${i + 1}`, paragraphs: [`Point ${i + 1}`] }));
  eq((await run(buildPptx(slides))).outcome, 'noProblems');
});
