import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';

const enc = (text) => new TextEncoder().encode(text);
const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
const head = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
const tail = '</w:body></w:document>';

function nested(depth) {
  return enc(`${head}${'<w:p>'.repeat(depth)}<w:r><w:t>Hi</w:t></w:r>${'</w:p>'.repeat(depth)}${tail}`);
}

function pack(document) {
  return zipSync({ '[Content_Types].xml': enc(types), '_rels/.rels': enc(rels), 'word/document.xml': document });
}

async function run(bytes) {
  return runPipeline({ name: 'deep.docx', size: bytes.length, buffer: bytes.slice().buffer }, nodeEnv);
}

test('a healthy document nested 20,000 levels deep is not called damaged', async () => {
  const result = await run(pack(nested(20000)));
  assert.equal(result.outcome, 'noProblems');
});

test('a document nested 20,000 levels deep and cut at 80% is repaired in a few seconds', async () => {
  const document = nested(20000);
  const started = Date.now();
  const result = await run(pack(document.subarray(0, Math.floor(document.length * 0.8))));
  assert.equal(result.outcome, 'partial');
  assert.ok(Date.now() - started < 10000, `took ${Date.now() - started} ms`);
});
