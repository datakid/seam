import { getAttr, setAttr, removeAttr, elementChildren, localName } from './xml-repair.js';
import { distance } from './ns-repair.js';
import { PARTS, rowOfPath } from './registry.js';
import { CT_DEFAULTS } from './constants.js';

const REL_ATTRS = ['Id', 'Type', 'Target', 'TargetMode'];
const REL_REQUIRED = ['Id', 'Type', 'Target'];
const TYPE_LIMIT = 2;
const DAMAGE = new Set(['ZIP_ENTRY_CRC', 'ZIP_ENTRY_TRUNCATED', 'XML_TRUNCATED_CLOSED', 'XML_REPAIRED', 'XML_DECLARATION_FIXED', 'XML_INVALID_BYTES', 'XML_HOLE_DROPPED']);
const NCNAME = /^[A-Za-z_][\w.-]*$/;
const GENERIC_LIMIT = 3;
const MARGIN = 2;

const knownRelTypes = new Set();
const knownContentTypes = new Set(Object.values(CT_DEFAULTS));
for (const row of PARTS) {
  if (row.relType) knownRelTypes.add(row.relType);
  if (row.relTypeStrict) knownRelTypes.add(row.relTypeStrict);
  for (const alt of row.relTypeAlt) knownRelTypes.add(alt);
  if (row.contentType) knownContentTypes.add(row.contentType);
  for (const alt of row.contentTypeAlt) knownContentTypes.add(alt);
}

function uniqueNearest(value, known, limit, margin = 1) {
  let best = null;
  let bestDistance = limit + margin;
  let second = Infinity;
  for (const candidate of known) {
    const d = distance(value, candidate, limit + margin);
    if (d < bestDistance) {
      second = bestDistance;
      best = candidate;
      bestDistance = d;
    } else if (d < second) second = d;
  }
  return best !== null && bestDistance <= limit && second - bestDistance >= margin ? best : null;
}

export function partDamaged(ctx, name) {
  return ctx.findings.some((entry) => entry.part === name && DAMAGE.has(entry.code));
}

export function fitPackageRootAttrs(root) {
  let dropped = 0;
  for (const [name] of [...root.attrs]) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
    removeAttr(root, name);
    dropped++;
  }
  return dropped;
}

export function fitRelationshipAttrs(root) {
  let fixed = 0;
  for (const node of elementChildren(root, 'Relationship')) {
    for (const [name] of [...node.attrs]) {
      if (REL_ATTRS.includes(name) || name.startsWith('xmlns')) continue;
      const missing = REL_REQUIRED.filter((wanted) => getAttr(node, wanted) === null);
      const lowered = name.toLowerCase();
      const near = missing.filter((wanted) => distance(lowered, wanted.toLowerCase(), 2) <= 2);
      const exact = near.filter((wanted) => wanted.toLowerCase() === lowered);
      const choice = exact.length === 1 ? exact[0] : near.length === 1 ? near[0] : null;
      if (choice) node.attrs.find((pair) => pair[0] === name)[0] = choice;
      else removeAttr(node, name);
      fixed++;
    }
  }
  return fixed;
}

export function fitRelationshipTypes(root, resolve) {
  let fixed = 0;
  for (const node of elementChildren(root, 'Relationship')) {
    const type = getAttr(node, 'Type');
    if (type !== null && knownRelTypes.has(type)) continue;
    const target = getAttr(node, 'Target');
    const external = (getAttr(node, 'TargetMode') || '').toLowerCase() === 'external';
    const row = target && !external ? rowOfPath(resolve(target) || '') : null;
    const targetType = row && row.relType && !row.main ? row.relType : null;
    let chosen = null;
    if (type !== null) {
      chosen = uniqueNearest(type, knownRelTypes, TYPE_LIMIT, MARGIN);
      if (!chosen && targetType && distance(type, targetType, 6) <= 6) chosen = targetType;
    } else if (targetType) chosen = targetType;
    if (!chosen) continue;
    setAttr(node, 'Type', chosen);
    fixed++;
  }
  return fixed;
}

export function fitRelationshipIds(root) {
  const used = new Set(elementChildren(root, 'Relationship').map((node) => getAttr(node, 'Id')));
  let fixed = 0;
  for (const node of elementChildren(root, 'Relationship')) {
    const id = getAttr(node, 'Id');
    if (id === null || NCNAME.test(id)) continue;
    const kept = id.replace(/[^A-Za-z0-9_.-]/g, '');
    if (kept === '') continue;
    const candidate = /^[A-Za-z_]/.test(kept) ? kept : `rId${kept}`;
    if (!NCNAME.test(candidate) || used.has(candidate)) continue;
    setAttr(node, 'Id', candidate);
    used.add(candidate);
    fixed++;
  }
  return fixed;
}

function expectedContentType(kind, key) {
  if (kind === 'Default') return { type: CT_DEFAULTS[key.toLowerCase()] || null, share: 0.4 };
  const row = rowOfPath(key.replace(/^\//, ''));
  if (!row || !row.contentType) return { type: null, share: 0 };
  return { type: row.contentType, share: row.kind === 'relationships' ? 0.4 : 0.25 };
}

export function fitContentTypeEntries(root) {
  let fixed = 0;
  for (const node of elementChildren(root)) {
    const kind = localName(node.name);
    if (kind !== 'Default' && kind !== 'Override') continue;
    if (node.children.length > 0) {
      for (const child of node.children) child.parent = null;
      node.children = [];
      fixed++;
    }
    const type = getAttr(node, 'ContentType');
    const key = getAttr(node, kind === 'Default' ? 'Extension' : 'PartName');
    if (type === null || key === null || knownContentTypes.has(type)) continue;
    const expected = expectedContentType(kind, key);
    let chosen = null;
    if (expected.type) {
      const limit = Math.floor(expected.type.length * expected.share);
      if (distance(type, expected.type, limit) <= limit) chosen = expected.type;
    }
    if (!chosen) chosen = uniqueNearest(type, knownContentTypes, GENERIC_LIMIT, MARGIN);
    if (!chosen) continue;
    setAttr(node, 'ContentType', chosen);
    fixed++;
  }
  return fixed;
}
