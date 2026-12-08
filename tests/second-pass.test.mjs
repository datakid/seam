import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { nodeEnv } from './support/reach/node-env.mjs';
import { docxEntries, pack } from './fixtures.js';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

async function run(name, bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer }, nodeEnv);
}

function outputBytes(result) {
  return result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
}

function replacePart(entries, name, content) {
  return entries.map(([n, old]) => (n === name ? [n, content] : [n, old]));
}

test('content types: an unreadable list next to a damaged copy of it leaves no copy, and a second pass finds nothing', async () => {
  const original = docxEntries().find(([n]) => n === '[Content_Types].xml')[1];
  const entries = replacePart(docxEntries(), '[Content_Types].xml', '\u0000\u0001 this is not a content types list');
  entries.push(['[Conten4_Types].xml', original]);
  const first = await run('sample.docx', pack(entries));
  const codes = first.findings.map((f) => f.code);
  assert.ok(codes.includes('CT_REBUILT'), JSON.stringify(codes));
  assert.ok(codes.includes('CT_COPY_REMOVED'), JSON.stringify(codes));
  const parts = Object.keys(unzipSync(outputBytes(first)));
  assert.ok(!parts.includes('[Conten4_Types].xml'), JSON.stringify(parts));
  const second = await run('sample.docx', outputBytes(first));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(second.findings.map((f) => f.code)));
});

test('relationships: a list cut inside 8 nested Relationship elements is flattened in one pass, and a second pass finds nothing', async () => {
  const rels = 'word/_rels/document.xml.rels';
  const open = (n, type, target) => `<Relationship Id="rId${n}" Type="${R}${type}" Target="${target}">`;
  const nested = [2, 3, 4, 5, 6, 7, 8].map((n) => open(n, 'styles', 'styles.xml')).join('');
  const cut = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${open(1, 'officeDocument', 'document.xml')}${nested}`;
  const first = await run('sample.docx', pack(replacePart(docxEntries(), rels, cut)));
  const text = strFromU8(unzipSync(outputBytes(first))[rels]);
  const root = /<Relationships[^>]*>([\s\S]*)<\/Relationships>/.exec(text);
  assert.ok(root, text.slice(0, 300));
  assert.ok(!/<Relationship\b(?:(?!\/>)[^>])*>\s*<Relationship\b/.test(root[1]), text.slice(0, 600));
  const second = await run('sample.docx', outputBytes(first));
  assert.equal(second.outcome, 'noProblems', JSON.stringify(second.findings.map((f) => f.code)));
});
