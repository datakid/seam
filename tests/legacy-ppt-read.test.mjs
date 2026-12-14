import test from 'node:test';
import assert from 'node:assert/strict';
import { readPpt, PPT_CODES } from '../js/core/legacy/ppt.js';
import { footers, slideWith } from './support/ppt-build.mjs';
import { titleMasterContainer, concat, record, atom, container, u32, chars, latin, header, persist, textBox, drawing, slideContainer, build, twoSlides } from './support/ppt-build.mjs';

test('readPpt: titles, body paragraphs and text boxes come out per slide in order', () => {
  const result = readPpt(twoSlides());
  assert.equal(result.slides.length, 2);
  assert.deepEqual(result.slides[0], { title: 'First title', paragraphs: ['Point A', 'Point B', 'Point C', 'Box on one'] });
  assert.deepEqual(result.slides[1], { title: 'Second title', paragraphs: ['Subtitle', 'Box on two'] });
  assert.deepEqual(result.findings, []);
  assert.equal(result.stats.slides, 2);
  assert.equal(result.stats.textAtoms, 6);
  assert.equal(result.stats.characters > 40, true);
});

test('readPpt: master and notes text lists are not read as slides', () => {
  const text = JSON.stringify(readPpt(twoSlides()).slides);
  assert.ok(!text.includes('MASTER TEXT') && !text.includes('NOTES TEXT'));
});

test('readPpt: byte text is decoded as Windows-1252', () => {
  const stream = build({ list: [persist(1, 256), header(0), latin([0x93, 0x48, 0x69, 0x94, 0x20, 0x80, 0xe9])], slides: [slideContainer()] });
  assert.equal(readPpt(stream).slides[0].title, '\u201cHi\u201d \u20ace\u0301'.normalize('NFC').replace('e\u0301', '\u00e9'));
});

test('readPpt: the persist directory decides which drawing belongs to which slide', () => {
  const stream = build({
    list: [persist(2, 257), header(0), chars('Second in list'), persist(1, 256), header(0), chars('First in list')],
    slides: [slideContainer(textBox(4, 'drawing one')), slideContainer(textBox(4, 'drawing two'))]
  });
  const result = readPpt(stream);
  assert.deepEqual(result.slides[0], { title: 'Second in list', paragraphs: ['drawing two'] });
  assert.deepEqual(result.slides[1], { title: 'First in list', paragraphs: ['drawing one'] });
  assert.deepEqual(result.findings, []);
});

test('readPpt: without a persist directory drawings are paired by order and it is said so', () => {
  const stream = build({
    list: [persist(1, 256), header(0), chars('A'), persist(2, 257), header(0), chars('B')],
    slides: [slideContainer(textBox(4, 'one')), slideContainer(textBox(4, 'two')), slideContainer(textBox(4, 'three'))],
    directory: false
  });
  const result = readPpt(stream);
  assert.deepEqual(result.slides.map((slide) => slide.paragraphs), [['one'], ['two'], ['three']]);
  assert.deepEqual(result.findings.map((finding) => finding.code), ['PPT_SLIDES_PAIRED_BY_ORDER', 'PPT_SLIDES_ADDED']);
  assert.equal(result.findings[1].n, 1);
});

test('readPpt: when the slide list is lost the slides come from the drawings', () => {
  const stream = concat([slideContainer(textBox(0, 'Alone'), textBox(4, 'Body')), slideContainer(textBox(4, 'Second'))]);
  const result = readPpt(stream);
  assert.deepEqual(result.slides, [{ title: 'Alone', paragraphs: ['Body'] }, { paragraphs: ['Second'] }]);
  assert.deepEqual(result.findings.map((finding) => finding.code), ['PPT_NO_DOCUMENT', 'PPT_SLIDE_LIST_MISSING']);
});

test('readPpt: a hole over one text atom drops it, keeps the rest and reports the hole', () => {
  const clean = twoSlides();
  const stream = clean.slice();
  const needle = Array.from(new TextEncoder().encode('S\u0000e\u0000c\u0000o\u0000n\u0000d\u0000'));
  let at = -1;
  for (let i = 0; i < stream.length; i++) if (needle.every((b, k) => stream[i + k] === b)) at = i;
  assert.ok(at > 8);
  const hole = [at - 8, at + needle.length + 4];
  stream.fill(0, hole[0], hole[1]);
  const result = readPpt({ bytes: stream, holes: [hole] });
  assert.equal(result.slides.length, 2);
  assert.equal(result.slides[0].title, 'First title');
  assert.ok(!JSON.stringify(result.slides).includes('Second'));
  assert.equal(result.slides[1].paragraphs.includes('Subtitle'), true);
  const codes = result.findings.map((finding) => finding.code);
  assert.ok(codes.includes('PPT_RESYNC') && codes.includes('PPT_HOLE_SKIPPED'));
});

test('readPpt: a hole inside a text atom keeps the text before it', () => {
  const stream = twoSlides();
  const needle = Array.from(new TextEncoder().encode('P\u0000o\u0000i\u0000n\u0000t\u0000 \u0000A\u0000'));
  let at = -1;
  for (let i = 0; i < stream.length; i++) if (needle.every((b, k) => stream[i + k] === b)) at = i;
  assert.ok(at > 8);
  const hole = [at + 2 * 10, at + 2 * 16];
  stream.fill(0, hole[0], hole[1]);
  const result = readPpt({ bytes: stream, holes: [hole] });
  assert.deepEqual(result.slides[0].paragraphs.slice(0, 2), ['Point A', 'Po']);
  assert.ok(result.findings.some((finding) => finding.code === 'PPT_TEXT_CUT'));
  assert.ok(result.findings.some((finding) => finding.code === 'PPT_HOLE_SKIPPED'));
});

test('readPpt: a stream that ends inside an atom keeps the text it has', () => {
  const stream = build({
    list: [persist(1, 256), header(0), chars('A title'), persist(2, 257), header(0), chars('Another')],
    slides: [slideContainer(textBox(4, 'Box on one')), slideContainer(textBox(4, 'Box on two'))],
    directory: false
  });
  const result = readPpt(stream.slice(0, stream.length - 6));
  assert.equal(result.slides.length, 2);
  assert.equal(result.slides[0].title, 'A title');
  assert.equal(result.slides[1].paragraphs[0], 'Box on ');
  const codes = result.findings.map((finding) => finding.code);
  assert.ok(codes.includes('PPT_TRUNCATED') && codes.includes('PPT_TEXT_CUT'));
});

test('readPpt: an encrypted presentation reports it and returns no slides', () => {
  const stream = concat([container(1000, [atom(1001, new Uint8Array(40))]), container(12052, [atom(4082, new Uint8Array(8))])]);
  const result = readPpt(stream);
  assert.deepEqual(result.slides, []);
  assert.deepEqual(result.findings.map((finding) => finding.code), ['PPT_ENCRYPTED']);
});

test('readPpt: nothing readable says so and never throws', () => {
  for (const input of [new Uint8Array(0), new Uint8Array(5), Uint8Array.from({ length: 400 }, () => 0), null, undefined, 'text', 7]) {
    const result = readPpt(input);
    assert.deepEqual(result.slides, []);
    assert.deepEqual(result.findings.map((finding) => finding.code), ['PPT_NO_RECORDS']);
  }
});

test('readPpt: random bytes and mutated streams never throw and give plain data', () => {
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  const base = twoSlides();
  for (let round = 0; round < 300; round++) {
    const bytes = round % 2 ? Uint8Array.from({ length: 200 + (next() % 800) }, () => next() & 0xff) : base.slice();
    if (round % 2 === 0) for (let k = 0; k < 20; k++) bytes[next() % bytes.length] = next() & 0xff;
    const holes = round % 3 === 0 ? [[next() % bytes.length, (next() % bytes.length) + 5]] : [];
    const result = readPpt({ bytes, holes });
    assert.ok(Array.isArray(result.slides) && Array.isArray(result.findings));
    for (const finding of result.findings) assert.ok(PPT_CODES.includes(finding.code), finding.code);
    for (const slide of result.slides) {
      assert.ok(Array.isArray(slide.paragraphs));
      assert.ok(slide.paragraphs.every((line) => typeof line === 'string'));
    }
  }
});

test('readPpt: it accepts the stream object a compound file reader returns', () => {
  const bytes = twoSlides();
  const result = readPpt({ bytes, complete: true, holes: [] });
  assert.equal(result.slides.length, 2);
  assert.equal(readPpt(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)).slides.length, 2);
});

test('readPpt: zero padding between two saves does not hide the later records', () => {
  const first = build({ list: [persist(1, 256), header(0), chars('Early')], slides: [slideContainer()] });
  const padding = new Uint8Array(487);
  const second = build({ list: [persist(1, 256), header(0), chars('Late text')], slides: [slideContainer(textBox(4, 'Box late'))] });
  const stream = concat([first, padding, second]);
  const result = readPpt({ bytes: stream, complete: true, holes: [] });
  assert.ok(result.slides.length >= 1);
  const text = JSON.stringify(result.slides);
  assert.ok(text.includes('Late text') || text.includes('Box late'), text);
});

const locate = (stream, text) => {
  const needle = Array.from(Buffer.from(text, 'utf16le'));
  let at = -1;
  for (let i = 0; i < stream.length; i++) if (needle.every((b, k) => stream[i + k] === b)) at = i;
  assert.ok(at > 8);
  return at;
};

const titled = (text) => build({ list: [persist(1, 256), header(0), chars(text)], slides: [slideContainer()] });

test('readPpt: a zero fill that no hole declares ends the text before it and says so', () => {
  const stream = titled('\u041a\u043b\u044e\u0447' + '\u0416'.repeat(20));
  const at = locate(stream, '\u041a\u043b\u044e\u0447');
  stream.fill(0, at + 8, at + 8 + 40);
  const result = readPpt(stream);
  assert.equal(result.slides[0].title, '\u041a\u043b\u044e\u0447');
  assert.ok(result.findings.some((finding) => finding.code === 'PPT_TEXT_CUT'));
});

test('readPpt: a zero fill that starts inside a two-byte character leaves no half character', () => {
  const stream = titled('\u041a\u043b\u044e\u0447' + '\u0416'.repeat(20));
  const at = locate(stream, '\u041a\u043b\u044e\u0447');
  stream.fill(0, at + 9, at + 9 + 40);
  const result = readPpt(stream);
  assert.equal(result.slides[0].title, '\u041a\u043b\u044e\u0447');
});

test('readPpt: a text atom that is only zeros is dropped and no NUL reaches a slide', () => {
  const stream = titled('X'.repeat(24));
  const at = locate(stream, 'X'.repeat(24));
  stream.fill(0, at, at + 48);
  const result = readPpt(stream);
  assert.ok(!JSON.stringify(result.slides).includes('\\u0000'));
  assert.ok(result.findings.some((finding) => finding.code === 'PPT_TEXT_CUT'));
});

test('readPpt: byte text ends at a run of zero bytes', () => {
  const bytes = [0x41, 0x62, 0x63, ...new Array(12).fill(0), 0x64, 0x65, 0x66];
  const stream = build({ list: [persist(1, 256), header(0), latin(bytes)], slides: [slideContainer()] });
  const result = readPpt(stream);
  assert.equal(result.slides[0].title, 'Abc');
  assert.ok(result.findings.some((finding) => finding.code === 'PPT_TEXT_CUT'));
});

test('readPpt: short runs of zero bytes in text are not a cut', () => {
  const bytes = [0x41, 0x62, 0x63, 0, 0, 0, 0x64];
  const stream = build({ list: [persist(1, 256), header(0), latin(bytes)], slides: [slideContainer()] });
  const result = readPpt(stream);
  assert.equal(result.slides[0].title, 'Abcd');
  assert.deepEqual(result.findings, []);
});

test('readPpt: the title master stored as a slide container is not a slide when the slide list is lost', () => {
  const stream = build({
    list: [],
    slides: [titleMasterContainer(textBox(0, 'Click to edit Master title style'), textBox(1, 'Click to edit Master text styles')), slideContainer(textBox(4, 'Real slide text'))]
  });
  const result = readPpt({ bytes: stream, complete: true, holes: [] });
  const text = JSON.stringify(result.slides);
  assert.ok(text.includes('Real slide text'), text);
  assert.ok(!text.includes('Click to edit'), text);
  assert.equal(result.slides.length, 1);
});

const withFooters = (documentExtra, slides, documentAtom) => build({ list: [persist(1, 256), header(0), chars('One'), persist(2, 257), header(0), chars('Two')], slides, documentExtra, documentAtom });

test('readPpt: the footer, header and fixed date of the document default are read for every slide that shows them', () => {
  const stream = withFooters([footers(3, 0x31, ['26 August 2004', 'Top line', 'Workshop'])], [slideContainer(textBox(4, 'Body one')), slideContainer(textBox(4, 'Body two'))]);
  const result = readPpt(stream);
  assert.deepEqual(result.slides.map((slide) => slide.paragraphs), [['Body one', 'Top line', 'Workshop', '26 August 2004'], ['Body two', 'Top line', 'Workshop', '26 August 2004']]);
  assert.deepEqual(result.findings, []);
});

test('readPpt: an automatic date and items that are switched off leave no text', () => {
  const stream = withFooters([footers(3, 0x03, ['26 August 2004', 'Top line', 'Workshop'])], [slideContainer(textBox(4, 'Body one')), slideContainer(textBox(4, 'Body two'))]);
  assert.deepEqual(readPpt(stream).slides.map((slide) => slide.paragraphs), [['Body one'], ['Body two']]);
});

test('readPpt: a slide with its own header and footer container replaces the default text and flags', () => {
  const stream = withFooters(
    [footers(3, 0x20, [undefined, undefined, 'Default footer'])],
    [slideContainer(textBox(4, 'Body one')), slideWith([footers(0, 0x20, [undefined, undefined, 'Own footer'])], textBox(4, 'Body two'))]
  );
  assert.deepEqual(readPpt(stream).slides.map((slide) => slide.paragraphs), [['Body one', 'Default footer'], ['Body two', 'Own footer']]);
  const off = withFooters([footers(3, 0x20, [undefined, undefined, 'Default footer'])], [slideContainer(textBox(4, 'Body one')), slideWith([footers(0, 0x00, [])], textBox(4, 'Body two'))]);
  assert.deepEqual(readPpt(off).slides.map((slide) => slide.paragraphs), [['Body one', 'Default footer'], ['Body two']]);
});

test('readPpt: the title slide shows no footer when the presentation omits it there', () => {
  const documentAtom = new Uint8Array(40);
  documentAtom[37] = 1;
  const stream = withFooters([footers(3, 0x20, [undefined, undefined, 'Workshop'])], [slideContainer(textBox(4, 'Body one')), slideContainer(textBox(4, 'Body two'))], documentAtom);
  assert.deepEqual(readPpt(stream).slides.map((slide) => slide.paragraphs), [['Body one'], ['Body two']]);
});
