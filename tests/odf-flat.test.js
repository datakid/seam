import { test, assert, eq, env } from './harness.js';
import { runPipeline } from '../js/core/pipeline.js';
import { buildFlat, flatXml, inputFor } from './support/reach/odf-build.mjs';

const enc = (text) => new TextEncoder().encode(text);

test('flat odf: a healthy spreadsheet is left alone in the browser', async () => {
  const result = await runPipeline(inputFor(buildFlat('spreadsheet'), 'a.fods'), env);
  eq(result.outcome, 'noProblems');
  eq(result.output, null);
  eq(result.detected.chip, 'FODS');
});

test('flat odf: a cut-short text file is closed and keeps its first paragraphs', async () => {
  const text = flatXml('text');
  const result = await runPipeline(inputFor(enc(text.slice(0, text.indexOf('Second paragraph') + 12)), 'a.fodt'), env);
  assert(result.output, result.outcome);
  eq(result.output.name, 'a (repaired).fodt');
  assert(new TextDecoder().decode(result.output.bytes).includes('First paragraph of the test document.'));
});

test('flat odf: a file with an unknown element has its text put into a new document', async () => {
  const result = await runPipeline(inputFor(enc(flatXml('text').replace('<office:body>', '<office:bogus/><office:body>').replace('</text:p></office:text>', '</office:text>')), 'a.fodt'), env);
  eq(result.outcome, 'salvaged');
  eq(result.output.name, 'a (salvaged text).odt');
});
