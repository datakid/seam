import { documentElement, localName, prefixOf, getAttr, setAttr, parseTree } from './xml-repair.js';
import { distance } from './ns-repair.js';
import { PARTS, rowOfPath } from './registry.js';
import { getTree, touch, addFinding, isRelsPath, isXmlPath } from './package.js';
import { partDamaged } from './opc-fit.js';
import { SCHEMA_VALUES } from './data/schema-values.js';

const STRICT_PREFIX = 'http://purl.oclc.org/ooxml/';
const NS_LIMIT = 6;
const INTACT_NS_LIMIT = 2;
const MIN_NAME = 4;

const CORE_FAMILIES = ['http://schemas.openxmlformats.org/', 'http://purl.oclc.org/ooxml/'];
const PACKAGE_NAMESPACES = [
  'http://schemas.openxmlformats.org/package/2006/content-types',
  'http://schemas.openxmlformats.org/package/2006/relationships',
  'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
  'http://schemas.openxmlformats.org/markup-compatibility/2006',
  'http://purl.oclc.org/ooxml/officeDocument/extendedProperties'
];
const DECLARATION_LIMIT = 2;

const coreNamespaces = new Set(PACKAGE_NAMESPACES);
for (const ns of SCHEMA_VALUES.known) if (CORE_FAMILIES.some((family) => ns.startsWith(family))) coreNamespaces.add(ns);

const knownRoots = new Set();
for (const row of PARTS) if (row.root) knownRoots.add(row.root.name);

function declaredNamespace(root) {
  const prefix = prefixOf(root.name);
  return getAttr(root, prefix ? `xmlns:${prefix}` : 'xmlns');
}

function fitDeclarations(root) {
  let fixed = 0;
  for (const [name, value] of [...root.attrs]) {
    if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
    if (!CORE_FAMILIES.some((family) => value.startsWith(family)) || coreNamespaces.has(value)) continue;
    let best = null;
    let bestDistance = DECLARATION_LIMIT + 1;
    let second = Infinity;
    for (const candidate of coreNamespaces) {
      const d = distance(value, candidate, DECLARATION_LIMIT + 1);
      if (d < bestDistance) {
        second = bestDistance;
        best = candidate;
        bestDistance = d;
      } else if (d < second) second = d;
    }
    if (best === null || bestDistance > DECLARATION_LIMIT || second - bestDistance < 1) continue;
    setAttr(root, name, best);
    fixed++;
  }
  return fixed;
}

export function fitRoot(root, expected, intact = false) {
  let fixed = fitDeclarations(root);
  const limit = intact ? INTACT_NS_LIMIT : NS_LIMIT;
  const local = localName(root.name);
  if (!intact && local !== expected.name && !knownRoots.has(local)) {
    const declared = declaredNamespace(root);
    const nameClose = local.length >= MIN_NAME && distance(local, expected.name, local.length >= 9 ? 2 : 1) <= (local.length >= 9 ? 2 : 1);
    const nsClose = declared !== null && declared !== expected.ns && distance(declared, expected.ns, NS_LIMIT) <= NS_LIMIT;
    if (nameClose || nsClose) {
      const prefix = prefixOf(root.name);
      root.name = prefix ? `${prefix}:${expected.name}` : expected.name;
      fixed++;
    }
  }
  if (localName(root.name) !== expected.name) return fixed;
  const prefix = prefixOf(root.name);
  const attr = prefix ? `xmlns:${prefix}` : 'xmlns';
  const declared = getAttr(root, attr);
  if (declared === expected.ns || (declared !== null && declared.startsWith(STRICT_PREFIX))) return fixed;
  if (declared === null || distance(declared, expected.ns, limit) <= limit) {
    setAttr(root, attr, expected.ns);
    fixed++;
  }
  return fixed;
}

const BIG_PART = 1000000;
const HEAD_LENGTH = 16384;

function rootNeedsNoFix(text, expected, intact) {
  const root = documentElement(parseTree(text.slice(0, HEAD_LENGTH)));
  return root !== null && fitRoot(root, expected, intact) === 0;
}

export function fitRoots(ctx) {
  let total = 0;
  for (const name of ctx.index.names()) {
    if (isRelsPath(name) || name === '[Content_Types].xml' || !isXmlPath(name)) continue;
    const row = rowOfPath(name);
    if (!row || !row.root) continue;
    const intact = !partDamaged(ctx, name);
    const part = ctx.parts.get(name);
    const text = part ? part.text : null;
    if (typeof text === 'string' && text.length > BIG_PART && !ctx.trees.has(name) && rootNeedsNoFix(text, row.root, intact)) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root) continue;
    const fixed = fitRoot(root, row.root, intact);
    if (fixed === 0) continue;
    touch(ctx, name);
    addFinding(ctx, 'ROOT_FIXED', name, { n: fixed });
    total += fixed;
  }
  return total;
}
