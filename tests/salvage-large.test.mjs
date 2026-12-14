import test from 'node:test';
import assert from 'node:assert/strict';
import { salvage } from '../js/core/salvage.js';

function sources(paragraphs) {
  const body = '<w:p><w:r><w:t>x</w:t></w:r></w:p>'.repeat(paragraphs);
  return new Map([['word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`]]);
}

test('salvaging a Word body with 250,000 paragraphs does not overflow the stack', () => {
  const built = salvage(sources(250000), 'docx', 'a.docx');
  assert.equal(built.ok, true);
  assert.ok(built.length >= 250000);
});

test('salvaging a Word body with 250,000 paragraphs from another part name does not overflow the stack either', () => {
  const map = sources(250000);
  const text = map.get('word/document.xml');
  const built = salvage(new Map([['word/other.xml', text]]), 'docx', 'a.docx');
  assert.equal(built.ok, true);
});
