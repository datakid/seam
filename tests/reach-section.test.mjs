import test from 'node:test';
import assert from 'node:assert/strict';
import { reachStats, reachLines, reachProblems } from '../tools/lib/reach-section.mjs';

const row = (id, kind, label, extra) => ({ id, kind, healthy: false, label, findings: [], judges: { lo: null, oxml: null }, recall: null, ...extra });

const rows = [
  row('h1', 'odf', 'noProblems', { healthy: true }),
  row('h2', 'odf', 'noProblems', { healthy: true }),
  row('d1', 'odf', 'repaired', { judges: { lo: { load: true }, oxml: null } }),
  row('d2', 'odf', 'partial', { judges: { lo: { load: false }, oxml: null } }),
  row('s1', 'doc', 'salvaged', { judges: { lo: { load: true }, oxml: { opens: true, errors: 0 } }, recall: 0.8 }),
  row('s2', 'doc', 'salvaged', { judges: { lo: { load: true }, oxml: { opens: true, errors: 0 } }, recall: 1 }),
  row('s3', 'xls', 'salvaged', { judges: { lo: null, oxml: null }, recall: null })
];

test('reach section: a clean set has no problems and a table row per kind', () => {
  const stats = reachStats(rows);
  assert.equal(stats.cases, 7);
  assert.equal(stats.odfHealthy, 2);
  assert.deepEqual(stats.odfFalseAlarms, []);
  assert.deepEqual(stats.odfRepairedRejected, []);
  assert.equal(stats.odfPartialRejected, 1);
  assert.equal(stats.salvaged, 3);
  assert.equal(stats.salvagedJudged, 2);
  assert.deepEqual(stats.salvagedRejected, []);
  assert.equal(stats.perKind.doc.medianRecall, 0.9);
  assert.equal(stats.perKind.xls.medianRecall, null);
  assert.deepEqual(reachProblems(stats), []);
  const text = reachLines(stats).join('\n');
  assert.ok(text.includes('| doc | 2 | 0 | 0.9 |'));
  assert.ok(text.includes('| xls | 1 | 0 | not measured |'));
  assert.ok(text.includes('healthy false alarms 0 of 2 (gate 0)'));
});

test('reach section: a healthy OpenDocument file that is not No problems found is a false alarm', () => {
  const stats = reachStats([...rows, row('h3', 'odf', 'repaired', { healthy: true })]);
  assert.deepEqual(stats.odfFalseAlarms, ['h3']);
  assert.equal(reachProblems(stats).length, 1);
  assert.ok(reachLines(stats).join('\n').includes('Failing cases (first 20): h3'));
});

test('reach section: a Repaired OpenDocument output that LibreOffice rejects fails the gate', () => {
  const stats = reachStats([...rows, row('d3', 'odf', 'repaired', { judges: { lo: { load: false }, oxml: null } })]);
  assert.deepEqual(stats.odfRepairedRejected, ['d3']);
  assert.match(reachProblems(stats)[0], /Repaired OpenDocument outputs/);
});

test('reach section: a salvaged output that either judge rejects fails the gate', () => {
  const stats = reachStats([
    ...rows,
    row('s4', 'ppt', 'salvaged', { judges: { lo: { load: true }, oxml: { opens: true, errors: 3 } } }),
    row('s5', 'doc', 'salvaged', { judges: { lo: { load: false }, oxml: null } }),
    row('s6', 'xls', 'salvaged', { judges: { lo: null, oxml: { opens: false, errors: -1 } } })
  ]);
  assert.deepEqual(stats.salvagedRejected, ['s4', 's5', 's6']);
  assert.match(reachProblems(stats).join(' '), /3 salvaged outputs/);
});

test('reach section: a legacy file that is not salvaged is not judged as a salvage', () => {
  const stats = reachStats([row('f1', 'doc', 'failed', { judges: { lo: { load: false }, oxml: null } })]);
  assert.equal(stats.salvaged, 0);
  assert.deepEqual(reachProblems(stats), []);
});
