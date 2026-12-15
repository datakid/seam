import { decodeEntities, escapeAttr, localName, prefixOf, documentElement, setAttr, removeAttr, removeNode } from './xml-repair.js';
import { distance } from './ns-repair.js';
import { getTree, touch, addFinding } from './package.js';
import { partDamaged } from './opc-fit.js';
import { PART_LIMIT } from './schema-check.js';
import { rowOfPath } from './registry.js';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const INTEGER = /^[+-]?\d+$/;
const REAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$|^[+-]?INF$|^NaN$/;
const INTEGER_PREFIX = /^[+-]?\d+/;
const REAL_PREFIX = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const HEX = /^(?:[0-9A-Fa-f]{2})*$/;
const BOOLEANS = new Set(['true', 'false', '1', '0', 'on', 'off', 't', 'f', 'True', 'False', 'TRUE', 'FALSE', 'ON', 'OFF', 'On', 'Off', 'T', 'F']);
const BOOLEAN_CHOICES = ['true', 'false', '1', '0'];
const HEAD = /^[A-Za-z0-9_.:-]+/;

export function openValues(raw) {
  const aliases = new Map(Object.entries(raw.namespaceAliases || {}));
  const namespaces = raw.namespaces;
  const known = new Set(namespaces);
  for (const strict of aliases.keys()) known.add(strict);
  const rows = new Map();
  for (const [index, group] of Object.entries(raw.elements)) {
    const ns = namespaces[Number(index)];
    for (const [local, list] of Object.entries(group)) rows.set(`${ns}|${local}`, list);
  }
  for (const [index, group] of Object.entries(raw.contexts || {})) {
    const ns = namespaces[Number(index)];
    for (const [local, parents] of Object.entries(group)) for (const [parent, list] of Object.entries(parents)) rows.set(`${ns}|${local}|${parent}`, list);
  }
  const texts = new Map();
  for (const [index, group] of Object.entries(raw.texts || {})) {
    const ns = namespaces[Number(index)];
    for (const [local, id] of Object.entries(group)) texts.set(`${ns}|${local}`, raw.specs[id]);
  }
  const strictOf = new Map([...aliases].map(([strict, transitional]) => [transitional, strict]));
  for (const [key, list] of [...rows]) {
    const bar = key.indexOf('|');
    const strict = strictOf.get(key.slice(0, bar));
    if (strict) rows.set(`${strict}${key.slice(bar)}`, list);
  }
  for (const [key, spec] of [...texts]) {
    const bar = key.indexOf('|');
    const strict = strictOf.get(key.slice(0, bar));
    if (strict) texts.set(`${strict}${key.slice(bar)}`, spec);
  }
  const parsed = new Map();
  const compiled = new Map();
  return {
    source: raw.source || null,
    aliases,
    known,
    enums: raw.enums,
    specs: raw.specs,
    patterns: raw.patterns,
    normalise(ns) {
      return aliases.get(ns) || ns;
    },
    textOf(ns, local) {
      return texts.get(`${aliases.get(ns) || ns}|${local}`) || null;
    },
    attributesOf(ns, local, parent = null) {
      const plain = `${aliases.get(ns) || ns}|${local}`;
      const key = parent !== null && rows.has(`${plain}|${parent}`) ? `${plain}|${parent}` : plain;
      if (parsed.has(key)) return parsed.get(key);
      const list = rows.get(key);
      let made = null;
      if (list) {
        made = new Map();
        for (const row of list) {
          const required = row.startsWith('!');
          const text = required ? row.slice(1) : row;
          const bar = text.indexOf('|');
          const equals = text.lastIndexOf('=');
          const index = text.slice(0, bar);
          const attrNs = index === '' ? '' : namespaces[Number(index)];
          made.set(`${attrNs}|${text.slice(bar + 1, equals)}`, { ns: attrNs, local: text.slice(bar + 1, equals), spec: raw.specs[Number(text.slice(equals + 1))], required });
        }
      }
      parsed.set(key, made);
      return made;
    },
    pattern(index) {
      if (!compiled.has(index)) {
        let made = null;
        try {
          made = new RegExp(`^(?:${raw.patterns[index]})$`);
        } catch {
          made = null;
        }
        compiled.set(index, made);
      }
      return compiled.get(index);
    }
  };
}

const TYPE_RANGE = {
  u8: [0n, 255n],
  i8: [-128n, 127n],
  u16: [0n, 65535n],
  i16: [-32768n, 32767n],
  u32: [0n, 4294967295n],
  i32: [-2147483648n, 2147483647n],
  u64: [0n, 18446744073709551615n],
  i64: [-9223372036854775808n, 9223372036854775807n]
};

function integerFits(code, text) {
  const range = TYPE_RANGE[code];
  if (!range) return INTEGER.test(text);
  if (!INTEGER.test(text)) return false;
  let value;
  try {
    value = BigInt(text.replace(/^\+/, ''));
  } catch {
    return false;
  }
  return value >= range[0] && value <= range[1];
}

const INTEGER_CODES = new Set(['u8', 'i8', 'u16', 'i16', 'u32', 'i32', 'u64', 'i64', 'int']);
const REAL_CODES = new Set(['dbl', 'dec', 'sgl']);
const PLAIN_NUMBER = /^(?:\d+\.?\d*|\.\d+)$/;

function within(range, number) {
  const [low, high, flags = 0] = range;
  if (low !== null && (flags & 1 ? number <= low : number < low)) return false;
  if (high !== null && (flags & 2 ? number >= high : number > high)) return false;
  return true;
}

function rangesFit(spec, trimmed, raw) {
  const range = spec[1];
  if (range) {
    const number = Number(trimmed);
    if (Number.isFinite(number) && !within(range, number)) return false;
  }
  const semantic = spec[2];
  if (semantic && PLAIN_NUMBER.test(raw) && !within(semantic, Number(raw))) return false;
  return true;
}

export function valueFits(values, spec, value) {
  const code = spec[0];
  if (code === 'o') return true;
  if (code === 's') {
    const [, minimum, maximum, pattern] = spec;
    if (minimum !== undefined && minimum !== null && value.length < minimum) return false;
    if (maximum !== undefined && maximum !== null && value.length > maximum) return false;
    if (pattern !== undefined && pattern !== null) {
      const expression = values.pattern(pattern);
      if (expression && !expression.test(value)) return false;
    }
    return true;
  }
  if (INTEGER_CODES.has(code)) {
    const text = value.trim();
    return integerFits(code, text) && rangesFit(spec, text, value);
  }
  if (REAL_CODES.has(code)) {
    const text = value.trim();
    return REAL.test(text) && rangesFit(spec, text, value);
  }
  if (code === 'b') return BOOLEANS.has(value);
  if (code === 'bb') return value === '' || BOOLEANS.has(value);
  if (code === 'hex') return HEX.test(value) && (spec[1] === undefined || value.length === spec[1] * 2);
  if (code === 'e') return values.enums[spec[1]].includes(value);
  if (code === 'u') return spec.slice(1).some((member) => valueFits(values, member, value));
  return true;
}

function snapTo(value, choices) {
  if (choices.includes(value)) return value;
  const lower = value.toLowerCase();
  const folded = choices.filter((choice) => choice.toLowerCase() === lower);
  if (folded.length === 1) return folded[0];
  const attempts = [value];
  const head = HEAD.exec(value);
  if (head && head[0] !== value) attempts.push(head[0]);
  for (const attempt of attempts) {
    if (choices.includes(attempt)) return attempt;
    const limit = attempt.length >= 24 ? 4 : attempt.length >= 8 ? 2 : attempt.length >= 4 ? 1 : 0;
    if (limit === 0) continue;
    let best = null;
    let bestDistance = limit + 1;
    let second = Infinity;
    for (const choice of choices) {
      const d = distance(attempt, choice, limit + 1);
      if (d < bestDistance) {
        second = bestDistance;
        best = choice;
        bestDistance = d;
      } else if (d < second) second = d;
    }
    if (best !== null && bestDistance <= limit && second - bestDistance >= 1) return best;
  }
  return null;
}

export function repairValue(values, spec, value) {
  const code = spec[0];
  if (code === 'u') {
    for (const member of spec.slice(1)) {
      const fixed = repairValue(values, member, value);
      if (fixed !== null) return fixed;
    }
    return null;
  }
  if (code === 'e') return snapTo(value, values.enums[spec[1]]);
  if (code === 'b' || code === 'bb') return snapTo(value, BOOLEAN_CHOICES);
  if (INTEGER_CODES.has(code) || REAL_CODES.has(code)) {
    const text = value.trim();
    const match = (INTEGER_CODES.has(code) ? INTEGER_PREFIX : REAL_PREFIX).exec(text);
    if (!match || /\d/.test(text.slice(match[0].length))) return null;
    return valueFits(values, spec, match[0]) ? match[0].replace(/^\+/, '') : null;
  }
  if (code === 'hex') {
    let text = value.replace(/[^0-9A-Fa-f]/g, '');
    if (spec[1] !== undefined) {
      if (text.length < spec[1] * 2) return null;
      text = text.slice(0, spec[1] * 2);
    } else if (text.length % 2 === 1) text = text.slice(0, -1);
    return text !== '' && valueFits(values, spec, text) ? text : null;
  }
  if (code === 's') {
    const [, , maximum, pattern] = spec;
    if (maximum !== undefined && maximum !== null && value.length > maximum) {
      const cut = value.slice(0, maximum);
      return valueFits(values, spec, cut) ? cut : null;
    }
    if (pattern !== undefined && pattern !== null) return repairGuid(values, spec, value);
    return null;
  }
  return null;
}

export function clampValue(values, spec, value) {
  const code = spec[0];
  if (code === 'u') {
    for (const member of spec.slice(1)) {
      const clamped = clampValue(values, member, value);
      if (clamped !== null) return clamped;
    }
    return null;
  }
  const integer = INTEGER_CODES.has(code);
  if (!integer && !REAL_CODES.has(code)) return null;
  const text = value.trim();
  if (!(integer ? INTEGER : REAL).test(text)) return null;
  if (integer && !integerFits(code, text)) return null;
  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const bound of boundsOf(spec)) {
    const candidate = String(bound);
    const distanceTo = Math.abs(bound - number);
    if (distanceTo < bestDistance && valueFits(values, spec, candidate)) {
      best = candidate;
      bestDistance = distanceTo;
    }
  }
  return best;
}

const GUID_TEMPLATES = ['{00000000-0000-0000-0000-000000000000}', '00000000-0000-0000-0000-000000000000'];

function guidTemplate(values, spec) {
  const expression = spec[3] === undefined || spec[3] === null ? null : values.pattern(spec[3]);
  return expression ? GUID_TEMPLATES.find((template) => expression.test(template)) || null : null;
}

function repairGuid(values, spec, value) {
  const template = guidTemplate(values, spec);
  let text = value.trim();
  if (!template) return null;
  if (text.length > template.length && valueFits(values, spec, text.slice(0, template.length))) text = text.slice(0, template.length);
  if (text.length !== template.length) return null;
  let changed = 0;
  let made = '';
  for (let i = 0; i < template.length; i += 1) {
    const wanted = template[i];
    const found = text[i];
    if (wanted === '0') {
      if (/[0-9A-Fa-f]/.test(found)) made += found;
      else {
        made += '0';
        changed += 1;
      }
    } else {
      made += wanted;
      if (found !== wanted) changed += 1;
    }
  }
  if (changed > 2) return null;
  for (const candidate of [made, made.toUpperCase(), made.toLowerCase()]) if (valueFits(values, spec, candidate)) return candidate;
  return null;
}

function mintGuid(values, spec, serial) {
  if (spec[0] !== 'u') return null;
  for (const member of spec.slice(1)) {
    if (member[0] !== 's') continue;
    const template = guidTemplate(values, member);
    if (!template) continue;
    const made = template.replace(/0{12}(?=\}?$)/, String(serial).padStart(12, '0'));
    if (valueFits(values, member, made)) return made;
  }
  return null;
}

function boundsOf(spec) {
  const found = [];
  for (const range of [spec[1], spec[2]]) {
    if (!Array.isArray(range)) continue;
    const [low, high, flags = 0] = range;
    if (low !== null && !(flags & 1)) found.push(low);
    if (high !== null && !(flags & 2)) found.push(high);
  }
  return found;
}

export function defaultValue(values, spec) {
  const code = spec[0];
  if (code === 'u') {
    for (const member of spec.slice(1)) {
      const fallback = defaultValue(values, member);
      if (fallback !== null) return fallback;
    }
    return null;
  }
  if (code === 'e') return values.enums[spec[1]][0];
  if (code === 'b' || code === 'bb') return 'false';
  if (INTEGER_CODES.has(code) || REAL_CODES.has(code)) {
    for (const candidate of ['0', ...boundsOf(spec).map(String), '1']) if (valueFits(values, spec, candidate)) return candidate;
    return null;
  }
  if (code === 'hex') return '00'.repeat(spec[1] === undefined ? 1 : spec[1]);
  if (code === 's') {
    const [, minimum, , pattern] = spec;
    if ((minimum === undefined || minimum === null || minimum === 0) && (pattern === undefined || pattern === null)) return '';
    const template = guidTemplate(values, spec);
    if (template) return template;
  }
  return null;
}

function scopeFor(node, parent) {
  let scope = parent;
  for (const [name, value] of node.attrs) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) {
      if (scope === parent) scope = new Map(parent);
      scope.set(name === 'xmlns' ? '' : name.slice(6), value);
    }
  }
  return scope;
}

function strictUnion(values, spec, ns, owner) {
  return spec[0] === 'u' && (values.aliases.has(ns) || values.aliases.has(owner));
}

function resolve(name, scope, isAttribute) {
  const prefix = prefixOf(name);
  if (prefix === 'xmlns' || name === 'xmlns') return XMLNS_NS;
  if (prefix === 'xml') return XML_NS;
  if (!prefix) return isAttribute ? '' : scope.get('') || '';
  return scope.has(prefix) ? scope.get(prefix) : null;
}

function ignorableFor(node, scope, inherited) {
  let set = inherited;
  for (const [name, value] of node.attrs) {
    if (localName(name) !== 'Ignorable' || resolve(name, scope, true) !== MC_NS) continue;
    if (set === inherited) set = new Set(inherited);
    for (const prefix of value.trim().split(/\s+/)) if (scope.has(prefix)) set.add(scope.get(prefix));
  }
  return set;
}

function opaque(parent, child) {
  const local = localName(child.name);
  return (local === 'ext' && localName(parent.name) === 'extLst') || local === 'Fallback';
}

function renameTarget(values, declared, ans, found, present) {
  if (found.length < 2) return null;
  const limit = found.length >= 8 ? 2 : 1;
  let best = null;
  let bestDistance = limit + 1;
  let second = Infinity;
  for (const attr of declared.values()) {
    if (values.normalise(attr.ns) !== values.normalise(ans) || present.has(`${values.normalise(attr.ns)}|${attr.local}`)) continue;
    const d = distance(found, attr.local, limit + 1);
    if (d < bestDistance) {
      second = bestDistance;
      best = attr;
      bestDistance = d;
    } else if (d < second) second = d;
  }
  return best !== null && bestDistance <= limit && second - bestDistance >= 1 ? best : null;
}

function leafText(node) {
  let text = '';
  for (const child of node.children) {
    if (child.type === 'el') return null;
    if (child.type === 'text') text += decodeEntities(child.raw);
    else if (child.type === 'cdata') text += child.raw;
  }
  return text;
}

function setLeafText(node, value) {
  node.children = [{ type: 'text', raw: escapeAttr(value), parent: node }];
}

function textRuleOf(values, node, ns, ignorable) {
  if (ns === null) return null;
  return values.textOf(ns, localName(node.name));
}

export function fixTree(values, root, limit = 1000000) {
  const result = { renamed: 0, snapped: 0, defaulted: 0, removed: 0, textSnapped: 0, textReset: 0, extensionsDropped: 0 };
  let minted = 0;
  const top = documentElement(root);
  if (!top) return result;
  const startScope = scopeFor(top, new Map());
  const stack = [{ node: top, scope: startScope, ignorable: ignorableFor(top, startScope, new Set()) }];
  let visited = 0;
  while (stack.length > 0 && visited++ < limit) {
    const { node, scope, ignorable } = stack.pop();
    const ns = resolve(node.name, scope, false);
    const declared = ns === null ? null : values.attributesOf(ns, localName(node.name), parentLocal(node));
    let dropped = false;
    if (declared) {
      const present = new Set();
      for (const [name] of node.attrs) {
        const owner = resolve(name, scope, true);
        if (owner !== null) present.add(`${values.normalise(owner)}|${localName(name)}`);
      }
      for (const pair of node.attrs.slice()) {
        const [name, raw] = pair;
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
        const owner = resolve(name, scope, true);
        if (owner === null || owner === XML_NS || owner === MC_NS || owner === XMLNS_NS) continue;
        if (owner !== '' && !values.known.has(owner)) continue;
        const key = `${values.normalise(owner)}|${localName(name)}`;
        let attr = declared.get(key);
        if (!attr && ignorable.has(owner)) continue;
        if (!attr) {
          const target = renameTarget(values, declared, owner, localName(name), present);
          if (!target) {
            removeAttr(node, name);
            present.delete(key);
            result.removed++;
            continue;
          }
          const prefix = prefixOf(name);
          const renamed = prefix ? `${prefix}:${target.local}` : target.local;
          pair[0] = renamed;
          present.delete(key);
          present.add(`${values.normalise(target.ns)}|${target.local}`);
          result.renamed++;
          attr = target;
        }
        const value = decodeEntities(raw);
        if (strictUnion(values, attr.spec, ns, owner) || valueFits(values, attr.spec, value)) continue;
        const fixed = repairValue(values, attr.spec, value);
        if (fixed !== null) {
          setAttr(node, pair[0], fixed);
          result.snapped++;
          continue;
        }
        if (ignorable.has(ns)) {
          dropped = true;
          break;
        }
        if (attr.required) {
          const clamped = clampValue(values, attr.spec, value);
          const fresh = clamped === null ? mintGuid(values, attr.spec, minted + 1) : null;
          if (fresh !== null) minted++;
          const fallback = clamped !== null ? clamped : fresh !== null ? fresh : defaultValue(values, attr.spec);
          if (fallback !== null) {
            setAttr(node, pair[0], fallback);
            result.defaulted++;
          }
        } else {
          removeAttr(node, pair[0]);
          present.delete(`${values.normalise(attr.ns)}|${attr.local}`);
          result.removed++;
        }
      }
    }
    if (dropped) {
      removeNode(node);
      result.extensionsDropped++;
      continue;
    }
    const rule = textRuleOf(values, node, ns, ignorable);
    const text = rule ? leafText(node) : null;
    if (text !== null && !valueFits(values, rule, text)) {
      const fixed = repairValue(values, rule, text);
      const fallback = fixed !== null ? fixed : (clampValue(values, rule, text) ?? defaultValue(values, rule));
      if (fixed !== null) {
        setLeafText(node, fixed);
        result.textSnapped++;
      } else if (fallback !== null) {
        setLeafText(node, fallback);
        result.textReset++;
      } else {
        removeNode(node);
        result.textReset++;
        continue;
      }
    }
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child.type === 'el' && !opaque(node, child)) {
        const childScope = scopeFor(child, scope);
        stack.push({ node: child, scope: childScope, ignorable: ignorableFor(child, childScope, ignorable) });
      }
    }
  }
  return result;
}

export function problemsOf(values, root) {
  const found = [];
  const top = documentElement(root);
  if (!top) return found;
  const startScope = scopeFor(top, new Map());
  const stack = [{ node: top, scope: startScope, ignorable: ignorableFor(top, startScope, new Set()) }];
  while (stack.length > 0) {
    const { node, scope, ignorable } = stack.pop();
    const ns = resolve(node.name, scope, false);
    const declared = ns === null ? null : values.attributesOf(ns, localName(node.name), parentLocal(node));
    if (declared) {
      for (const [name, raw] of node.attrs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
        const owner = resolve(name, scope, true);
        if (owner === null || owner === XML_NS || owner === MC_NS || owner === XMLNS_NS) continue;
        if (owner !== '' && !values.known.has(owner)) continue;
        const attr = declared.get(`${values.normalise(owner)}|${localName(name)}`);
        if (!attr && ignorable.has(owner)) continue;
        if (!attr) found.push({ kind: 'undeclared', element: node.name, attr: name, value: raw });
        else if (!strictUnion(values, attr.spec, ns, owner) && !valueFits(values, attr.spec, decodeEntities(raw))) found.push({ kind: 'value', element: node.name, attr: name, value: raw });
      }
    }
    const rule = textRuleOf(values, node, ns, ignorable);
    const text = rule ? leafText(node) : null;
    if (text !== null && !valueFits(values, rule, text)) found.push({ kind: 'text', element: node.name, value: text });
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child.type === 'el' && !opaque(node, child)) {
        const childScope = scopeFor(child, scope);
        stack.push({ node: child, scope: childScope, ignorable: ignorableFor(child, childScope, ignorable) });
      }
    }
  }
  return found;
}

export function parentLocal(node) {
  const parent = node.parent;
  return parent && parent.type === 'el' ? localName(parent.name) : null;
}

const GLOSSARY_PART = /^word\/glossary\/(?!document\.xml$)(.+)$/i;

export function schemaRowOf(name) {
  const row = rowOfPath(name);
  if (row) return row;
  const match = GLOSSARY_PART.exec(name);
  return match ? rowOfPath(`word/${match[1]}`) : null;
}

let loading = null;

export function loadSchemaValues(env) {
  if (env && env.schemaValues !== undefined) return Promise.resolve(env.schemaValues);
  if (!loading) loading = import('./data/schema-values.js').then((module) => module.SCHEMA_VALUES, () => null);
  return loading;
}

const DAMAGED_PARTS = new Set(['ZIP_ENTRY_CRC', 'ZIP_ENTRY_TRUNCATED', 'XML_TRUNCATED_CLOSED', 'XML_REPAIRED', 'XML_DECLARATION_FIXED', 'XML_INVALID_BYTES', 'XML_HOLE_DROPPED']);

function knownRoot(values, root) {
  const prefix = prefixOf(root.name);
  const wanted = prefix ? `xmlns:${prefix}` : 'xmlns';
  for (const [name, value] of root.attrs) if (name === wanted) return values.known.has(decodeEntities(value));
  return false;
}

export async function fitValues(ctx, env) {
  const names = [...new Set(ctx.findings.filter((f) => DAMAGED_PARTS.has(f.code) && f.part).map((f) => f.part))];
  if (names.length === 0) return { checked: false };
  const values = await loadSchemaValues(env);
  if (!values || !values.source) return { checked: false };
  let renamed = 0;
  let snapped = 0;
  let defaulted = 0;
  let removed = 0;
  let textSnapped = 0;
  let textReset = 0;
  let extensionsDropped = 0;
  let parts = 0;
  for (const name of names) {
    const part = ctx.parts.get(name);
    if (!part || !part.isXml || !partDamaged(ctx, name)) continue;
    const row = schemaRowOf(name);
    if (row && !row.root) continue;
    if (typeof part.text === 'string' && part.text.length > PART_LIMIT) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root || (!row && !knownRoot(values, root))) continue;
    const result = fixTree(values, tree);
    const total = result.renamed + result.snapped + result.defaulted + result.removed + result.textSnapped + result.textReset + result.extensionsDropped;
    if (total === 0) continue;
    touch(ctx, name);
    parts++;
    renamed += result.renamed;
    snapped += result.snapped;
    defaulted += result.defaulted;
    removed += result.removed;
    textSnapped += result.textSnapped;
    textReset += result.textReset;
    extensionsDropped += result.extensionsDropped;
  }
  if (renamed > 0) addFinding(ctx, 'ATTR_NAMES_FIXED', null, { n: renamed, parts });
  if (snapped > 0) addFinding(ctx, 'ATTR_VALUES_FIXED', null, { n: snapped, parts });
  if (defaulted + removed > 0) addFinding(ctx, 'ATTR_DROPPED', null, { n: defaulted + removed, parts });
  if (textSnapped > 0) addFinding(ctx, 'TEXT_VALUES_FIXED', null, { n: textSnapped, parts });
  if (textReset > 0) addFinding(ctx, 'TEXT_RESET', null, { n: textReset, parts });
  if (extensionsDropped > 0) addFinding(ctx, 'EXTENSION_DROPPED', null, { n: extensionsDropped, parts });
  return { checked: true, renamed, snapped, defaulted, removed, textSnapped, textReset, extensionsDropped };
}
