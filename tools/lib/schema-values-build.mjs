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
const UNION_NUMBERS = {
  'xsd:int': 'i32',
  'xsd:unsignedInt': 'u32',
  'xsd:integer': 'int',
  'w:ST_DecimalNumber': 'int',
  'w:ST_UnsignedDecimalNumber': 'u64',
  'w:ST_NonNegativeDecimalNumber': 'int',
  'w:ST_UnsignedDecimalNumberMin1': 'int',
  'w:ST_SignedDecimalNumberMax-1': 'int',
  'w:ST_SignedDecimalNumberMax-2': 'int'
};
const UNION_ENUMS = { 'w:ST_HexColorAuto': ['auto'] };
const REAL_TYPES = { DoubleValue: 'dbl', DecimalValue: 'dec', SingleValue: 'sgl' };
const BOOLEAN_TYPES = { BooleanValue: 'b', OnOffValue: 'b', TrueFalseValue: 'b', TrueFalseBlankValue: 'bb' };

const INTEGER_CODES = new Set(Object.values(INTEGER_RANGES));
const REAL_CODES = new Set(Object.values(REAL_TYPES));
const LOW_OPEN = 1;
const HIGH_OPEN = 2;

function narrowBound(left, right, pick) {
  if (left === null) return right;
  if (right === null) return left;
  return pick(left, right);
}

function toRange(minimum, minimumInclusive, maximum, maximumInclusive, integer) {
  let low = minimum;
  let high = maximum;
  let flags = 0;
  if (low !== null && !minimumInclusive) {
    if (integer) low = Math.floor(low) + 1;
    else flags |= LOW_OPEN;
  }
  if (high !== null && !maximumInclusive) {
    if (integer) high = Math.ceil(high) - 1;
    else flags |= HIGH_OPEN;
  }
  if (low === null && high === null) return null;
  return flags === 0 ? [low, high] : [low, high, flags];
}

function intersect(left, right) {
  if (!left) return right;
  if (!right) return left;
  const [lowLeft, highLeft, flagsLeft = 0] = left;
  const [lowRight, highRight, flagsRight = 0] = right;
  let low = lowLeft;
  let high = highLeft;
  let flags = 0;
  if (lowRight !== null && (low === null || lowRight > low || (lowRight === low && flagsRight & LOW_OPEN))) {
    low = lowRight;
    flags |= flagsRight & LOW_OPEN;
  } else if (low !== null) flags |= flagsLeft & LOW_OPEN;
  if (highRight !== null && (high === null || highRight < high || (highRight === high && flagsRight & HIGH_OPEN))) {
    high = highRight;
    flags |= flagsRight & HIGH_OPEN;
  } else if (high !== null) flags |= flagsLeft & HIGH_OPEN;
  return flags === 0 ? [low, high] : [low, high, flags];
}

function loosen(left, right) {
  if (!left || !right) return null;
  const [lowLeft, highLeft, flagsLeft = 0] = left;
  const [lowRight, highRight, flagsRight = 0] = right;
  let low = null;
  let high = null;
  let flags = 0;
  if (lowLeft !== null && lowRight !== null) {
    if (lowLeft < lowRight) {
      low = lowLeft;
      flags |= flagsLeft & LOW_OPEN;
    } else if (lowRight < lowLeft) {
      low = lowRight;
      flags |= flagsRight & LOW_OPEN;
    } else {
      low = lowLeft;
      flags |= flagsLeft & flagsRight & LOW_OPEN;
    }
  }
  if (highLeft !== null && highRight !== null) {
    if (highLeft > highRight) {
      high = highLeft;
      flags |= flagsLeft & HIGH_OPEN;
    } else if (highRight > highLeft) {
      high = highRight;
      flags |= flagsRight & HIGH_OPEN;
    } else {
      high = highLeft;
      flags |= flagsLeft & flagsRight & HIGH_OPEN;
    }
  }
  if (low === null && high === null) return null;
  return flags === 0 ? [low, high] : [low, high, flags];
}

function facetRange(checks, integer) {
  let minimum = null;
  let minimumInclusive = true;
  let maximum = null;
  let maximumInclusive = true;
  for (const check of checks) {
    if (check.Name !== 'NumberValidator') continue;
    const a = argsOf(check);
    const lower = [];
    const upper = [];
    if (a.MinInclusive !== undefined) lower.push([Number(a.MinInclusive), true]);
    if (a.MinExclusive !== undefined) lower.push([Number(a.MinExclusive), false]);
    if (a.IsPositive === 'True') lower.push([0, false]);
    if (a.IsNonNegative === 'True') lower.push([0, true]);
    if (a.MaxInclusive !== undefined) upper.push([Number(a.MaxInclusive), true]);
    if (a.MaxExclusive !== undefined) upper.push([Number(a.MaxExclusive), false]);
    for (const [value, inclusive] of lower) {
      if (!Number.isFinite(value)) continue;
      if (minimum === null || value > minimum || (value === minimum && !inclusive)) {
        minimum = value;
        minimumInclusive = inclusive;
      }
    }
    for (const [value, inclusive] of upper) {
      if (!Number.isFinite(value)) continue;
      if (maximum === null || value < maximum || (value === maximum && !inclusive)) {
        maximum = value;
        maximumInclusive = inclusive;
      }
    }
  }
  return toRange(minimum, minimumInclusive, maximum, maximumInclusive, integer);
}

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

export function buildValues({ schemas, namespaces, source, dropNamespace = () => false, constraints = [], leaves = [] }) {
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

  function unionSpec(members) {
    const specs = [];
    const seen = new Set();
    for (const v of members) {
      let member = null;
      if (v.Name === 'NumberValidator') {
        const numeric = UNION_NUMBERS[v.Type];
        if (numeric) {
          const range = facetRange([v], true);
          member = range ? [numeric, range] : [numeric];
        }
      } else if (v.Name === 'StringValidator') {
        const a = argsOf(v);
        if (a.Pattern !== undefined && Object.keys(a).length === 1) member = ['s', null, null, patternId(a.Pattern)];
        else if (a.Length !== undefined && Object.keys(a).length === 1 && /Hex/.test(v.Type || '')) member = ['hex', Number(a.Length)];
      } else if (v.Name === 'EnumValidator') {
        const names = UNION_ENUMS[v.Type];
        if (names) member = ['e', enumId(names)];
      }
      if (!member) return ['o'];
      const key = JSON.stringify(member);
      if (seen.has(key)) continue;
      seen.add(key);
      specs.push(member);
    }
    return specs.length === 0 ? ['o'] : ['u', ...specs];
  }

  function specOf(attribute, fileIndex, semantic) {
    const base = String(attribute.Type || '').replace(/<.*$/, '');
    const checks = (attribute.Validators || []).filter((v) => ['StringValidator', 'NumberValidator', 'EnumValidator'].includes(v.Name));
    if (attribute.Type.startsWith('ListValue')) return ['o'];
    if ((attribute.Validators || []).some((v) => v.UnionId !== undefined)) return unionSpec(attribute.Validators.filter((v) => v.UnionId !== undefined));
    if (base === 'EnumValue') {
      const match = /^EnumValue<(.*)>$/.exec(attribute.Type);
      const name = match ? match[1].slice(match[1].lastIndexOf('.') + 1) : null;
      const values = (name && enumByFile[fileIndex].get(name)) || (name && enumAny.has(name) && [...enumAny.get(name)]) || null;
      if (!values || values.length === 0) return ['o'];
      return ['e', enumId(values)];
    }
    if (BOOLEAN_TYPES[base]) return [BOOLEAN_TYPES[base]];
    const numeric = INTEGER_RANGES[base] || REAL_TYPES[base];
    if (numeric) {
      const integer = INTEGER_CODES.has(numeric);
      const range = facetRange(checks, integer);
      const sem = semantic ? toRange(semantic.minimum, semantic.minimumInclusive, semantic.maximum, semantic.maximumInclusive, integer) : null;
      return { numeric, range, sem };
    }
    if (base === 'HexBinaryValue') {
      let length = null;
      for (const v of checks) if (v.Name === 'StringValidator' && argsOf(v).Length !== undefined) length = Number(argsOf(v).Length);
      return length === null ? ['hex'] : ['hex', length];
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
      if (minimum === null && maximum === null && pattern === null && length === null) return ['s'];
      return ['s', minimum, maximum, pattern, length];
    }
    return ['o'];
  }

  function combine(left, right) {
    if (!Array.isArray(left) && !Array.isArray(right) && left.numeric === right.numeric) {
      return { numeric: left.numeric, range: loosen(left.range, right.range), sem: loosen(left.sem, right.sem) };
    }
    return JSON.stringify(left) === JSON.stringify(right) ? left : ['o'];
  }

  function combineText(left, right) {
    if (Array.isArray(left) && Array.isArray(right) && left[0] === 'e' && right[0] === 'e') {
      return ['e', enumId([...new Set([...enums[left[1]], ...enums[right[1]]])])];
    }
    return combine(left, right);
  }

  function finish(descriptor) {
    if (Array.isArray(descriptor)) return specId(descriptor);
    const { numeric, range, sem } = descriptor;
    if (sem) return specId([numeric, range, sem]);
    return specId(range ? [numeric, range] : [numeric]);
  }

  function semanticOf(type, fileIndex) {
    const found = new Map();
    let cursor = type;
    let cursorFile = fileIndex;
    for (let depth = 0; cursor && depth < 8; depth++) {
      const list = constraints[fileOfType.has(cursor) ? fileOfType.get(cursor) : cursorFile];
      const own = list && cursor.ClassName ? list.get(cursor.ClassName) : null;
      for (const item of own || []) {
        const last = found.get(item.attribute);
        const range = { ...item };
        if (last) {
          const merged = intersect(
            toRange(last.minimum, last.minimumInclusive, last.maximum, last.maximumInclusive, false),
            toRange(item.minimum, item.minimumInclusive, item.maximum, item.maximumInclusive, false)
          );
          found.set(item.attribute, { minimum: merged[0], minimumInclusive: !((merged[2] || 0) & LOW_OPEN), maximum: merged[1], maximumInclusive: !((merged[2] || 0) & HIGH_OPEN) });
        } else found.set(item.attribute, range);
      }
      const next = baseOf(cursor, abstractTypes);
      if (next) cursorFile = fileOfType.has(next) ? fileOfType.get(next) : cursorFile;
      cursor = next;
    }
    return found;
  }

  const parentsOf = new Map();
  for (const { type } of all) {
    if (type.Name.endsWith('/') || !type.Children) continue;
    const parent = splitName(type.Name).element.replace(/^.*:/, '');
    for (const child of type.Children) {
      if (!parentsOf.has(child.Name)) parentsOf.set(child.Name, new Set());
      parentsOf.get(child.Name).add(parent);
    }
  }
  const contributions = new Map();
  const merged = new Map();
  const textSpecs = new Map();
  const notText = new Set();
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
    const own = new Map();
    if (!contributions.has(key)) contributions.set(key, []);
    contributions.get(key).push({ parents: parentsOf.get(type.Name) || new Set(), rows: own });
    const leaf = type.IsLeafText && type.ClassName && leaves[fileIndex] ? leaves[fileIndex].get(type.ClassName) : null;
    if (!type.IsLeafText) notText.add(key);
    if (leaf) {
      const spec = specOf({ Type: leaf.type, Validators: leaf.validators }, fileIndex, null);
      textSpecs.set(key, textSpecs.has(key) ? combineText(textSpecs.get(key), spec) : spec);
    }
    const semantic = semanticOf(type, fileIndex);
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
        const spec = specOf(attribute, fileOfType.has(cursor) ? fileOfType.get(cursor) : cursorFile, semantic.get(parsed.local));
        const row = { ns: parsed.ns, local: parsed.local, spec, required };
        own.set(id, { ...row });
        if (!attributes.has(id)) attributes.set(id, row);
        else {
          const kept = attributes.get(id);
          kept.spec = combine(kept.spec, spec);
          if (!required) kept.required = false;
        }
      }
      const next = baseOf(cursor, abstractTypes);
      if (next) cursorFile = fileOfType.has(next) ? fileOfType.get(next) : cursorFile;
      cursor = next;
    }
  }

  const rowText = (row) => `${row.required ? '!' : ''}${nsId(row.ns)}|${row.local}=${finish(row.spec)}`;
  const sortRows = (rows) => [...rows].sort((a, b) => a.ns.localeCompare(b.ns) || a.local.localeCompare(b.local));
  const isOpen = (spec) => Array.isArray(spec) && spec[0] === 'o';
  const elements = {};
  const contexts = {};
  let attributeCount = 0;
  let contextCount = 0;
  for (const key of [...merged.keys()].sort()) {
    const attributes = merged.get(key);
    const bar = key.indexOf('|');
    const ns = key.slice(0, bar);
    const local = key.slice(bar + 1);
    const rows = sortRows(attributes.values()).map(rowText);
    attributeCount += rows.length;
    const index = nsId(ns);
    if (!elements[index]) elements[index] = {};
    elements[index][local] = rows;
    const list = contributions.get(key);
    const clashes = [...attributes].some(([id, row]) => isOpen(row.spec) && list.some((entry) => entry.rows.has(id) && !isOpen(entry.rows.get(id).spec)));
    if (!clashes) continue;
    const parents = new Set(list.flatMap((entry) => [...entry.parents]));
    for (const parent of [...parents].sort()) {
      const group = new Map();
      for (const entry of list) {
        if (!entry.parents.has(parent)) continue;
        for (const [id, row] of entry.rows) {
          if (!group.has(id)) group.set(id, { ...row });
          else {
            const kept = group.get(id);
            kept.spec = combine(kept.spec, row.spec);
            if (!row.required) kept.required = false;
          }
        }
      }
      if (!contexts[index]) contexts[index] = {};
      if (!contexts[index][local]) contexts[index][local] = {};
      contexts[index][local][parent] = sortRows(group.values()).map(rowText);
      contextCount++;
    }
  }
  const texts = {};
  let textCount = 0;
  for (const key of [...textSpecs.keys()].sort()) {
    const spec = textSpecs.get(key);
    if (notText.has(key)) {
      problems.add(`text rule dropped for ${key}`);
      continue;
    }
    if (Array.isArray(spec) && (spec[0] === 'o' || (spec[0] === 's' && spec.length === 1))) continue;
    const bar = key.indexOf('|');
    const index = nsId(key.slice(0, bar));
    if (!texts[index]) texts[index] = {};
    texts[index][key.slice(bar + 1)] = finish(spec);
    textCount++;
  }
  const namespaceAliases = {};
  for (const ns of nsList) {
    const strict = toStrictNs(ns);
    if (strict !== ns) namespaceAliases[strict] = ns;
  }
  const table = { source, format: 1, namespaces: nsList, namespaceAliases, enums, patterns, specs, elements };
  if (contextCount > 0) table.contexts = contexts;
  if (textCount > 0) table.texts = texts;
  return { table, stats: { elements: merged.size, attributes: attributeCount, contexts: contextCount, texts: textCount, specs: specs.length, enums: enums.length, patterns: patterns.length, problems: [...problems] } };
}
