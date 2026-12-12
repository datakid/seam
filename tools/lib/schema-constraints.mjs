import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CLASS_LINE = /^\s*(?:public|internal)\s+(?:sealed\s+|abstract\s+)?(?:partial\s+)?class\s+([A-Za-z0-9_]+)\b/;
const RANGE_CALL = /AttributeValueRangeConstraint\(builder\.CreateQName\("([^"]+)"\),\s*(true|false),\s*([^,]+),\s*(true|false),\s*([^,]+),\s*(true|false)\)/;

function bound(text) {
  const value = text.trim();
  if (value === 'double.NegativeInfinity' || value === 'double.PositiveInfinity') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function parseRangeConstraints(dir) {
  const byFile = new Map();
  let skipped = 0;
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.g.cs')).sort()) {
    const classes = new Map();
    let current = null;
    for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const header = CLASS_LINE.exec(line);
      if (header) {
        current = header[1];
        continue;
      }
      const call = RANGE_CALL.exec(line);
      if (!call || current === null) continue;
      const minimum = bound(call[3]);
      const maximum = bound(call[5]);
      if (call[2] !== 'true' || minimum === undefined || maximum === undefined) {
        skipped++;
        continue;
      }
      if (!classes.has(current)) classes.set(current, []);
      const colon = call[1].indexOf(':');
      classes.get(current).push({
        attribute: colon === -1 ? call[1] : call[1].slice(colon + 1),
        minimum,
        minimumInclusive: call[4] === 'true',
        maximum,
        maximumInclusive: call[6] === 'true'
      });
    }
    byFile.set(name.replace(/\.g\.cs$/, ''), classes);
  }
  return { byFile, skipped };
}
