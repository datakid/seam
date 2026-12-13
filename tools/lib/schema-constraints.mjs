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

const TEXT_VALUE = /return new ([A-Za-z0-9_.]+(?:<[^>]*>)?)\s*\{\s*InnerText\s*=\s*text\s*\}/;
const VALIDATOR_CALL = /builder\.AddValidator(?:<[^>]*>)?\((?:new\s+)?(NumberValidator|StringValidator|EnumValidator)(?:\(\)\s*(\{.*\})|\.Instance)\)/;

function unquote(text) {
  return text.replace(/\\(["\\])/g, '$1');
}

function initializer(text) {
  const args = [];
  let at = text.indexOf('{') + 1;
  const end = text.lastIndexOf('}');
  while (at < end) {
    const head = /\s*([A-Za-z0-9_]+)\s*=\s*\(/y;
    head.lastIndex = at;
    const found = head.exec(text);
    if (!found) break;
    at = head.lastIndex;
    let value;
    if (text[at] === '"') {
      let stop = at + 1;
      while (stop < end && text[stop] !== '"') stop += text[stop] === '\\' ? 2 : 1;
      value = unquote(text.slice(at + 1, stop));
      at = stop + 1;
    } else {
      const stop = text.indexOf(')', at);
      value = text.slice(at, stop).trim();
      at = stop;
    }
    if (text[at] === ')') at++;
    const normal = value === 'true' ? 'True' : value === 'false' ? 'False' : value.replace(/(?<=\d)(?:UL|LU|L|U|D|F|M)$/i, '');
    args.push({ Name: found[1], Value: normal });
    while (at < end && /[\s,]/.test(text[at])) at++;
  }
  return args;
}

export function parseLeafTexts(dir) {
  const byFile = new Map();
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.g.cs')).sort()) {
    const classes = new Map();
    let current = null;
    for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const header = CLASS_LINE.exec(line);
      if (header) {
        current = header[1];
        continue;
      }
      if (current === null) continue;
      const value = TEXT_VALUE.exec(line);
      if (value) {
        classes.set(current, { type: value[1], validators: [] });
        continue;
      }
      const call = VALIDATOR_CALL.exec(line);
      if (call && classes.has(current)) classes.get(current).validators.push({ Name: call[1], Arguments: call[2] ? initializer(call[2]) : [] });
    }
    byFile.set(name.replace(/\.g\.cs$/, ''), classes);
  }
  return byFile;
}
