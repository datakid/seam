import { test, assert, eq, env } from './harness.js';
import { runPipeline } from '../js/core/pipeline.js';
import { readDoc } from '../js/core/legacy/doc.js';
import { strictRead } from '../js/core/zip-read.js';
import { buildCfb } from './support/reach/cfb-build.mjs';
import { buildDocStreams, streamsFor } from './support/reach/doc-build.mjs';

const file = (options) => {
  const built = buildDocStreams(options);
  return buildCfb([{ path: 'WordDocument', data: built.word }, { path: '1Table', data: built.table }]).bytes;
};

const inputFor = (bytes, name) => ({ name, size: bytes.length, buffer: bytes.slice().buffer });

test('doc: pieces of both widths are read in character order with fields and tables flattened', () => {
  const r = readDoc(streamsFor(buildDocStreams({ pieces: [{ text: 'one Ж ', wide: true, at: 0x2000 }, { text: 'two \u0013 PAGE \u0014 3\u0015\r', at: 0x900 }, { text: 'a\u0007b\u0007\u0007', at: 0x1000 }] })));
  eq(r.status, 'ok');
  eq(r.paragraphs.join('|'), 'one Ж two  3|a|b');
});

test('doc: a hole drops only the characters inside it', () => {
  const built = buildDocStreams({ text: 'abcdefghij\r' });
  const r = readDoc({ word: { bytes: built.word, holes: [[0x803, 0x806]] }, '1Table': { bytes: built.table, holes: [] } });
  eq(r.paragraphs.join('|'), 'abc|ghij');
  eq(r.findings[0].code, 'DOC_TEXT_LOST');
});

test('doc: a .doc file becomes a salvaged .docx that the package checks accept', async () => {
  const result = await runPipeline(inputFor(file({ text: 'Quarterly report\rCosts fell & revenue grew.\r' }), 'report.doc'), env);
  eq(result.outcome, 'salvaged');
  eq(result.detected.chip, 'DOC');
  eq(result.output.name, 'report (salvaged text).docx');
  assert(result.findings.some((f) => f.code === 'SALVAGE_TEXT_ONLY'));
  const zip = strictRead(result.output.bytes, 0);
  eq(zip.intact, true);
  assert(new TextDecoder().decode(zip.entries.find((e) => e.name === 'word/document.xml').data).includes('Costs fell &amp; revenue grew.'));
});

test('doc: a password-protected .doc is not supported and a blank one fails, with no output', async () => {
  const locked = await runPipeline(inputFor(file({ text: 'x\r', encrypted: true }), 'locked.doc'), env);
  eq(locked.outcome, 'notSupported');
  eq(locked.output, null);
  const blank = await runPipeline(inputFor(file({ text: '\r' }), 'blank.doc'), env);
  eq(blank.outcome, 'failed');
  eq(blank.output, null);
});
