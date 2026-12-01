export const LEGACY_KINDS = ['doc', 'xls', 'ppt'];

function median(values) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function loRejects(row) {
  return Boolean(row.judges && row.judges.lo && row.judges.lo.load === false);
}

function sdkRejects(row) {
  const sdk = row.judges && row.judges.oxml;
  return Boolean(sdk && (sdk.opens === false || (typeof sdk.errors === 'number' && sdk.errors > 0)));
}

function judged(row) {
  return Boolean(row.judges && (row.judges.lo || row.judges.oxml));
}

export function reachStats(rows) {
  const odf = rows.filter((row) => row.kind === 'odf');
  const legacy = rows.filter((row) => LEGACY_KINDS.includes(row.kind));
  const salvaged = legacy.filter((row) => row.label === 'salvaged');
  const labels = {};
  for (const row of rows) {
    const key = `${row.kind}:${row.label}`;
    labels[key] = (labels[key] || 0) + 1;
  }
  const perKind = {};
  for (const kind of [...new Set(rows.map((row) => row.kind))].sort()) {
    const group = rows.filter((row) => row.kind === kind);
    perKind[kind] = {
      cases: group.length,
      healthy: group.filter((row) => row.healthy).length,
      medianRecall: median(group.filter((row) => typeof row.recall === 'number').map((row) => row.recall))
    };
  }
  return {
    cases: rows.length,
    labels,
    perKind,
    odfHealthy: odf.filter((row) => row.healthy).length,
    odfFalseAlarms: odf.filter((row) => row.healthy && row.label !== 'noProblems').map((row) => row.id),
    odfRepaired: odf.filter((row) => row.label === 'repaired').length,
    odfRepairedRejected: odf.filter((row) => row.label === 'repaired' && loRejects(row)).map((row) => row.id),
    odfPartialRejected: odf.filter((row) => row.label === 'partial' && loRejects(row)).length,
    salvaged: salvaged.length,
    salvagedJudged: salvaged.filter(judged).length,
    salvagedRejected: salvaged.filter((row) => loRejects(row) || sdkRejects(row)).map((row) => row.id)
  };
}

export function reachLines(stats) {
  const lines = [];
  lines.push(`Cases: ${stats.cases}. Labels: ${Object.entries(stats.labels).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, n]) => `${key} ${n}`).join(', ')}.`);
  lines.push('');
  lines.push('| Kind | Cases | Healthy | Median text recall |');
  lines.push('|---|---|---|---|');
  for (const [kind, row] of Object.entries(stats.perKind)) lines.push(`| ${kind} | ${row.cases} | ${row.healthy} | ${row.medianRecall === null ? 'not measured' : row.medianRecall} |`);
  lines.push('');
  lines.push(`OpenDocument: healthy false alarms ${stats.odfFalseAlarms.length} of ${stats.odfHealthy} (gate 0); Repaired outputs LibreOffice rejects ${stats.odfRepairedRejected.length} of ${stats.odfRepaired} (gate 0); Partially repaired outputs LibreOffice rejects ${stats.odfPartialRejected} (tracked, not gated).`);
  lines.push('');
  lines.push(`Older binary files: salvaged outputs ${stats.salvaged}, judged ${stats.salvagedJudged}; salvaged outputs a judge rejects ${stats.salvagedRejected.length} (gate 0).`);
  const named = [...stats.odfFalseAlarms, ...stats.odfRepairedRejected, ...stats.salvagedRejected];
  if (named.length > 0) {
    lines.push('');
    lines.push(`Failing cases (first 20): ${named.slice(0, 20).join(', ')}.`);
  }
  return lines;
}

export function reachProblems(stats) {
  const problems = [];
  if (stats.odfFalseAlarms.length > 0) problems.push(`${stats.odfFalseAlarms.length} healthy OpenDocument files called a problem`);
  if (stats.odfRepairedRejected.length > 0) problems.push(`${stats.odfRepairedRejected.length} Repaired OpenDocument outputs that LibreOffice rejects`);
  if (stats.salvagedRejected.length > 0) problems.push(`${stats.salvagedRejected.length} salvaged outputs from older binary files that a judge rejects`);
  return problems;
}
