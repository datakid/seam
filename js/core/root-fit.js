import { documentElement, localName, prefixOf, getAttr, setAttr } from './xml-repair.js';
import { distance } from './ns-repair.js';
import { PARTS, rowOfPath } from './registry.js';
import { getTree, touch, addFinding, isRelsPath, isXmlPath } from './package.js';
import { partDamaged } from './opc-fit.js';

const STRICT_PREFIX = 'http://purl.oclc.org/ooxml/';
const NS_LIMIT = 6;
const MIN_NAME = 4;

const knownRoots = new Set();
for (const row of PARTS) if (row.root) knownRoots.add(row.root.name);

function declaredNamespace(root) {
  const prefix = prefixOf(root.name);
  return getAttr(root, prefix ? `xmlns:${prefix}` : 'xmlns');
}

export function fitRoot(root, expected) {
  let fixed = 0;
  const local = localName(root.name);
  if (local !== expected.name && !knownRoots.has(local)) {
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
  if (declared === null || distance(declared, expected.ns, NS_LIMIT) <= NS_LIMIT) {
    setAttr(root, attr, expected.ns);
    fixed++;
  }
  return fixed;
}

export function fitRoots(ctx) {
  let total = 0;
  for (const name of ctx.index.names()) {
    if (isRelsPath(name) || name === '[Content_Types].xml' || !isXmlPath(name)) continue;
    if (!partDamaged(ctx, name)) continue;
    const row = rowOfPath(name);
    if (!row || !row.root) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root) continue;
    const fixed = fitRoot(root, row.root);
    if (fixed === 0) continue;
    touch(ctx, name);
    addFinding(ctx, 'ROOT_FIXED', name, { n: fixed });
    total += fixed;
  }
  return total;
}
