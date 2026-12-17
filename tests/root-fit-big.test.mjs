import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { docxEntries } from './fixtures.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const PARAGRAPH = '<w:p><w:r><w:t>Paragraph of filler text for a large part.</w:t></w:r></w:p>';

function bigDocument(change) {
  const entries = docxEntries().map(([name, content]) => {
    if (name !== 'word/document.xml') return [name, strToU8(content)];
    const grown = content.replace('</w:body>', `${PARAGRAPH.repeat(20000)}</w:body>`);
    return [name, strToU8(change(grown))];
  });
  const files = {};
  for (const [name, data] of entries) files[name] = [data, { level: 0 }];
  return zipSync(files);
}

async function run(bytes) {
  return runPipeline({ name: 'Big.docx', size: bytes.length, buffer: bytes.slice().buffer }, nodeEnv);
}

const codes = (result) => result.findings.map((f) => f.code);
const documentOf = (result) => strFromU8(unzipSync(result.output.bytes)['word/document.xml']);

test('a large main part whose root namespace is a character off is repaired and reported', async () => {
  const bytes = bigDocument((text) => text.replace(`xmlns:w="${W}"`, `xmlns:w="${W.replace('main', 'maim')}"`));
  assert.ok(bytes.length > 1000000);
  const result = await run(bytes);
  assert.ok(codes(result).includes('ROOT_FIXED'), JSON.stringify(codes(result)));
  assert.ok(documentOf(result).includes(`xmlns:w="${W}"`));
});

test('a large main part whose root start tag is longer than the head that is looked at is still repaired', async () => {
  const declarations = Array.from({ length: 700 }, (_, i) => ` xmlns:zz${i}="urn:example:namespace:number:${i}"`).join('');
  const bytes = bigDocument((text) => text.replace('<w:document ', `<w:document${declarations} `).replace(`xmlns:w="${W}"`, `xmlns:w="${W.replace('main', 'maim')}"`));
  const result = await run(bytes);
  assert.ok(codes(result).includes('ROOT_FIXED'), JSON.stringify(codes(result)));
  assert.ok(documentOf(result).includes(`xmlns:w="${W}"`));
});

test('a large healthy main part is left alone', async () => {
  const result = await run(bigDocument((text) => text));
  assert.equal(result.outcome, 'noProblems', JSON.stringify(codes(result)));
  assert.ok(!codes(result).includes('ROOT_FIXED'));
});
