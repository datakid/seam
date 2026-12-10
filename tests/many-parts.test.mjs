import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';

const enc = (s) => new TextEncoder().encode(s);
const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
const document = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>';

test('a package with 20,000 unreferenced parts is read in seconds, not minutes', async () => {
  const files = { '[Content_Types].xml': enc(types), '_rels/.rels': enc(rels), 'word/document.xml': enc(document) };
  for (let i = 0; i < 20000; i++) files[`word/media/x${i}.bin`] = enc(`x${i}`);
  const zip = zipSync(files, { level: 0 });
  const started = Date.now();
  const result = await runPipeline({ name: 'many.docx', size: zip.length, buffer: zip.buffer }, nodeEnv);
  assert.ok(Date.now() - started < 10000);
  assert.equal(result.outcome, 'noProblems');
});
