import { test, assert, eq, env } from './harness.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyOdf } from '../js/core/odf/repair.js';
import { buildOdf, odfEntries, packOdf, inputFor } from './support/reach/odf-build.mjs';

test('odf: a healthy text document is left alone in the browser', async () => {
  const result = await runPipeline(inputFor(buildOdf('text', { picture: true }), 'a.odt'), env);
  eq(result.outcome, 'noProblems');
  eq(result.output, null);
  eq(result.detected.chip, 'ODT');
});

test('odf: a spreadsheet with a lost manifest and broken XML is repaired and verified', async () => {
  const entries = odfEntries('spreadsheet')
    .filter(([name]) => name !== 'META-INF/manifest.xml')
    .map(([name, content]) => (name === 'content.xml' ? [name, content.replace('</table:table>', '')] : [name, content]));
  const result = await runPipeline(inputFor(packOdf(entries), 'a.ods'), env);
  eq(result.outcome, 'repaired');
  assert(result.findings.some((f) => f.code === 'ODF_MANIFEST_REBUILT'));
  assert(result.findings.some((f) => f.code === 'XML_REPAIRED'));
  eq((await verifyOdf(result.output.bytes, env)).ok, true);
  eq(result.output.name, 'a (repaired).ods');
});

test('odf: a cut-short presentation never throws and any output verifies', async () => {
  const bytes = buildOdf('presentation', { picture: true });
  for (const pct of [30, 55, 80, 95]) {
    const result = await runPipeline(inputFor(bytes.slice(0, Math.floor((bytes.length * pct) / 100)), 'a.odp'), env);
    if (result.output) eq((await verifyOdf(result.output.bytes, env)).ok, true, `cut ${pct}`);
  }
});
