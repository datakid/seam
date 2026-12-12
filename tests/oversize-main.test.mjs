import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';

const TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';

function docx(paragraphs) {
  const body = '<w:p><w:r><w:t>A paragraph of the size test.</w:t></w:r></w:p>'.repeat(paragraphs);
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  const bytes = zipSync({ '[Content_Types].xml': strToU8(TYPES), '_rels/.rels': strToU8(RELS), 'word/document.xml': strToU8(document) });
  const data = bytes.slice();
  return { name: 'a.docx', size: data.length, buffer: data.buffer };
}

test('a valid file whose main part is over the size limit says it was not checked, not that the part could not be read', async () => {
  const result = await runPipeline(docx(200), { ...nodeEnv, xmlPartLimit: 2000 });
  assert.equal(result.outcome, 'failed');
  assert.match(result.sentence, /was not checked/);
  assert.match(result.sentence, /may be fine/);
  assert.doesNotMatch(result.sentence, /could not be read as XML/);
});

test('the same file under the limit has no problems', async () => {
  const result = await runPipeline(docx(200), { ...nodeEnv, xmlPartLimit: 64 * 1024 * 1024 });
  assert.equal(result.outcome, 'noProblems');
});
