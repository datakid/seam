import { toStrictNs } from '../../js/core/registry.js';

const MODULE_HEAD = "import { openValues } from '../schema-values.js';\nexport const SCHEMA_VALUES_RAW = ";
const MODULE_TAIL = ';\nexport const SCHEMA_VALUES = openValues(SCHEMA_VALUES_RAW);\nexport default SCHEMA_VALUES;\n';

export function valuesText(table, path) {
  const json = JSON.stringify(table);
  return path.endsWith('.js') ? `${MODULE_HEAD}${json}${MODULE_TAIL}` : json;
}

const INTEGER_RANGES = {
  ByteValue: 'u8',
  SByteValue: 'i8',
  UInt16Value: 'u16',
  Int16Value: 'i16',
  UInt32Value: 'u32',
  Int32Value: 'i32',
  UInt64Value: 'u64',
  Int64Value: 'i64',
  IntegerValue: 'int'
};
const REAL_TYPES = { DoubleValue: 'dbl', DecimalValue: 'dec', SingleValue: 'sgl' };
const BOOLEAN_TYPES = { BooleanValue: 'b', OnOffValue: 'b', TrueFalseValue: 'b', TrueFalseBlankValue: 'bb' };

function splitName(name) {
  const slash = name.indexOf('/');
  return { ct: name.slice(0, slash), element: name.slice(slash + 1) };
}

function qname(value, prefixes) {
  const colon = value.indexOf(':');
  const prefix = colon === -1 ? '' : value.slice(0, colon);
  const local = colon === -1 ? value : value.slice(colon + 1);
  return { local, ns: prefix === '' ? '' : prefixes.has(prefix) ? prefixes.get(prefix) : null };
}

function argsOf(validator) {
  const out = {};
  for (const arg of validator.Arguments || []) out[arg.Name] = arg.Value;
  return out;
}

function baseOf(type, abstractTypes) {
  if (!type.IsDerived || !type.BaseClass) return null;
  const slash = type.Name.indexOf('/');
  const ct = type.Name.slice(0, slash);
  const sameCt = abstractTypes.byName.get(`${ct}/`);
  if (sameCt && sameCt.ClassName === type.BaseClass) return sameCt;
  const candidates = abstractTypes.byClass.get(type.BaseClass) || [];
  const prefix = ct.slice(0, ct.indexOf(':'));
  return candidates.find((c) => c.Name.startsWith(`${prefix}:`)) || candidates[0] || null;
}

export function buildValues({ schemas, namespaces, source, dropNamespace = () => false }) {
  const prefixes = new Map();
  for (const entry of namespaces) if (entry.Prefix) prefixes.set(entry.Prefix, entry.Uri);
  const problems = new Set();
  const all = [];
  const enumByFile = [];
  const enumAny = new Map();
  schemas.forEach((schema, fileIndex) => {
    const local = new Map();
    for (const item of schema.Enums || []) {
      const values = (item.Facets || []).map((facet) => facet.Value).filter((value) => value !== undefined);
      local.set(item.Name, values);
      if (!enumAny.has(item.Name)) enumAny.set(item.Name, new Set());
      for (const value of values) enumAny.get(item.Name).add(value);
    }
    enumByFile.push(local);
    for (const type of schema.Types || []) if (type.Name) all.push({ type, fileIndex });
  });
  const abstractTypes = { byName: new Map(), byClass: new Map() };
  for (const { type } of all) {
    if (!type.IsAbstract) continue;
    abstractTypes.byName.set(type.Name, type);
    if (!type.ClassName) continue;
    if (!abstractTypes.byClass.has(type.ClassName)) abstractTypes.byClass.set(type.ClassName, []);
    abstractTypes.byClass.get(type.ClassName).push(type);
  }
  const fileOfType = new Map(all.map(({ type, fileIndex }) => [type, fileIndex]));

  const nsList = [];
  const nsIndex = new Map();
  const nsId = (ns) => {
    if (ns === '') return '';
    if (!nsIndex.has(ns)) {
      nsIndex.set(ns, nsList.length);
      nsList.push(ns);
    }
    return nsIndex.get(ns);
  };
  const enums = [];
  const enumIndex = new Map();
  const enumId = (values) => {
    const key = JSON.stringify(values);
    if (!enumIndex.has(key)) {
      enumIndex.set(key, enums.length);
      enums.push(values);
    }
    return enumIndex.get(key);
  };
  const patterns = [];
  const patternIndex = new Map();
  const patternId = (text) => {
    if (!patternIndex.has(text)) {
      patternIndex.set(text, patterns.length);
      patterns.push(text);
    }
    return patternIndex.get(text);
  };
  const specs = [];
  const specIndex = new Map();
  const specId = (spec) => {
    const key = JSON.stringify(spec);
    if (!specIndex.has(key)) {
      specIndex.set(key, specs.length);
      specs.push(spec);
    }
    return specIndex.get(key);
  };

  function specOf(attribute, fileIndex) {
    const base = String(attribute.Type || '').replace(/<.*$/, '');
    const checks = (attribute.Validators || []).filter((v) => ['StringValidator', 'NumberValidator', 'EnumValidator'].includes(v.Name));
    if (checks.some((v) => v.UnionId !== undefined) || attribute.Type.startsWith('ListValue')) return specId(['o']);
    if (base === 'EnumValue') {
      const match = /^EnumValue<(.*)>$/.exec(attribute.Type);
      const name = match ? match[1].slice(match[1].lastIndexOf('.') + 1) : null;
      const values = (name && enumByFile[fileIndex].get(name)) || (name && enumAny.has(name) && [...enumAny.get(name)]) || null;
      if (!values || values.length === 0) return specId(['o']);
      return specId(['e', enumId(values)]);
    }
    if (BOOLEAN_TYPES[base]) return specId([BOOLEAN_TYPES[base]]);
    if (INTEGER_RANGES[base]) return specId([INTEGER_RANGES[base]]);
    if (REAL_TYPES[base]) return specId([REAL_TYPES[base]]);
    if (base === 'HexBinaryValue') {
      let length = null;
      for (const v of checks) if (v.Name === 'StringValidator' && argsOf(v).Length !== undefined) length = Number(argsOf(v).Length);
      return specId(length === null ? ['hex'] : ['hex', length]);
    }
    if (base === 'StringValue') {
      let minimum = null;
      let maximum = null;
      let pattern = null;
      let length = null;
      for (const v of checks) {
        if (v.Name !== 'StringValidator') continue;
        const a = argsOf(v);
        if (a.MinLength !== undefined) minimum = Number(a.MinLength);
        if (a.MaxLength !== undefined) maximum = Number(a.MaxLength);
        if (a.Pattern !== undefined) pattern = patternId(a.Pattern);
        if (a.Length !== undefined) length = Number(a.Length);
      }
      if (minimum === null && maximum === null && pattern === null && length === null) return specId(['s']);
      return specId(['s', minimum, maximum, pattern, length]);
    }
    return specId(['o']);
  }

  const merged = new Map();
  for (const { type, fileIndex } of all) {
    if (type.Name.endsWith('/')) continue;
    const { element } = splitName(type.Name);
    const { local, ns } = qname(element, prefixes);
    if (ns === null || ns === '') {
      problems.add(`unresolved element ${type.Name}`);
      continue;
    }
    if (dropNamespace(ns)) continue;
    const key = `${ns}|${local}`;
    if (!merged.has(key)) merged.set(key, new Map());
    const attributes = merged.get(key);
    const seen = new Set();
    let cursor = type;
    let cursorFile = fileIndex;
    for (let depth = 0; cursor && depth < 8; depth++) {
      for (const attribute of cursor.Attributes || []) {
        const parsed = qname(attribute.QName, prefixes);
        if (parsed.ns === null) {
          problems.add(`unresolved attribute prefix ${attribute.QName}`);
          continue;
        }
        const id = `${parsed.ns}|${parsed.local}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const required = (attribute.Validators || []).some((v) => v.Name === 'RequiredValidator');
        const spec = specOf(attribute, fileOfType.has(cursor) ? fileOfType.get(cursor) : cursorFile);
        const row = { ns: parsed.ns, local: parsed.local, spec, required };
        if (!attributes.has(id)) attributes.set(id, row);
        else {
          const kept = attributes.get(id);
          if (kept.spec !== spec) kept.spec = specId(['o']);
          if (!required) kept.required = false;
        }
      }
      const next = baseOf(cursor, abstractTypes);
      if (next) cursorFile = fileOfType.has(next) ? fileOfType.get(next) : cursorFile;
      cursor = next;
    }
  }

  const elements = {};
  let attributeCount = 0;
  for (const key of [...merged.keys()].sort()) {
    const attributes = merged.get(key);
    const bar = key.indexOf('|');
    const ns = key.slice(0, bar);
    const rows = [...attributes.values()]
      .sort((a, b) => a.ns.localeCompare(b.ns) || a.local.localeCompare(b.local))
      .map((row) => `${row.required ? '!' : ''}${nsId(row.ns)}|${row.local}=${row.spec}`);
    attributeCount += rows.length;
    const index = nsId(ns);
    if (!elements[index]) elements[index] = {};
    elements[index][key.slice(bar + 1)] = rows;
  }
  const namespaceAliases = {};
  for (const ns of nsList) {
    const strict = toStrictNs(ns);
    if (strict !== ns) namespaceAliases[strict] = ns;
  }
  const table = { source, format: 1, namespaces: nsList, namespaceAliases, enums, patterns, specs, elements };
  return { table, stats: { elements: merged.size, attributes: attributeCount, specs: specs.length, enums: enums.length, patterns: patterns.length, problems: [...problems] } };
}
