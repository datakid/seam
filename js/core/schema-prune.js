import { decodeEntities, documentElement, localName, prefixOf, parseTree, removeNode, serializeTree, setAttr } from './xml-repair.js';
import { getTree, touch, addFinding } from './package.js';
import { partDamaged } from './opc-fit.js';
import { rowOfPath } from './registry.js';
import { checkTree } from './schema-fit.js';
import { fillMissing, openedTable } from './schema-fill.js';
import { problemsOf, loadSchemaValues, defaultValue } from './schema-values.js';

const ROUNDS = 8;
const PART_SIZE = 4 * 1024 * 1024;
const DAMAGED_PARTS = new Set(['ZIP_ENTRY_CRC', 'ZIP_ENTRY_TRUNCATED', 'XML_TRUNCATED_CLOSED', 'XML_REPAIRED', 'XML_DECLARATION_FIXED', 'XML_INVALID_BYTES', 'XML_HOLE_DROPPED']);

const REGENERABLE = [
  /^word\/(styles|numbering|settings|fontTable|webSettings|stylesWithEffects)\.xml$/,
  /^word\/theme\/theme\d+\.xml$/,
  /^xl\/(styles|theme\/theme\d+)\.xml$/,
  /^ppt\/(theme\/theme\d+|presProps|viewProps|tableStyles)\.xml$/,
  /^docProps\/(app|core|custom)\.xml$/
];

function holdsText(node) {
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const child of current.children) {
      if (child.type === 'text' || child.type === 'cdata') {
        if (/\S/.test(child.raw)) return true;
      } else if (child.type === 'el') stack.push(child);
    }
  }
  return false;
}

function namespaceOf(node) {
  const prefix = prefixOf(node.name);
  const wanted = prefix ? `xmlns:${prefix}` : 'xmlns';
  for (let current = node; current && current.type === 'el'; current = current.parent) {
    for (const [key, value] of current.attrs) if (key === wanted) return decodeEntities(value);
  }
  return '';
}

function problemCount(table, values, tree) {
  return checkTree(table, tree, 400).findings.length + (values ? problemsOf(values, tree).length : 0);
}

function prefixFor(node, table, ns) {
  const wanted = table.normalise(ns);
  for (let current = node; current && current.type === 'el'; current = current.parent) {
    for (const [key, value] of current.attrs) {
      if (key.startsWith('xmlns:') && table.normalise(decodeEntities(value)) === wanted) return key.slice(6);
    }
  }
  return null;
}

function fillAttributes(table, values, finding) {
  const node = finding.node;
  const entry = finding.entry;
  if (!node || !entry) return 0;
  let added = 0;
  for (const attr of entry.attrs) {
    if (!attr.required) continue;
    let name = attr.local;
    if (attr.ns !== '') {
      const prefix = prefixFor(node, table, attr.ns);
      if (prefix === null) continue;
      name = `${prefix}:${attr.local}`;
    }
    if (node.attrs.some(([existing]) => existing === name)) continue;
    let value = null;
    if (values) {
      const declared = values.attributesOf(namespaceOf(node), localName(node.name));
      const row = declared ? declared.get(`${values.normalise(attr.ns)}|${attr.local}`) : null;
      if (row) value = defaultValue(values, row.spec);
    }
    if (value === null && attr.default !== undefined && attr.default !== null) value = String(attr.default);
    if (value === null) continue;
    setAttr(node, name, value);
    added++;
  }
  return added;
}

export function pruneTree(table, values, tree) {
  const result = { removed: 0, filled: 0 };
  for (let round = 0; round < ROUNDS; round++) {
    const findings = checkTree(table, tree, 400).findings;
    let progressed = false;
    const seen = new Set();
    for (const finding of findings) {
      if ((finding.kind === 'unexpected' || finding.kind === 'repeat') && finding.child && !seen.has(finding.child)) {
        seen.add(finding.child);
        if (holdsText(finding.child)) continue;
        removeNode(finding.child);
        result.removed++;
        progressed = true;
      } else if (finding.kind === 'attr') {
        const added = fillAttributes(table, values, finding);
        if (added > 0) {
          result.filled += added;
          progressed = true;
        }
      }
    }
    if (!progressed) break;
  }
  const filled = fillMissing(tree, table);
  result.filled += filled.added.length;
  return result;
}

function reset(root) {
  root.attrs = root.attrs.filter(([name]) => name === 'xmlns' || name.startsWith('xmlns:'));
  for (const child of root.children.slice()) removeNode(child);
}

export async function pruneParts(ctx, env, source) {
  const names = [...new Set(ctx.findings.filter((f) => DAMAGED_PARTS.has(f.code) && f.part).map((f) => f.part))];
  if (names.length === 0 || !source || (env && env.schemaPrune === false)) return { checked: false };
  const table = openedTable(source);
  const values = await loadSchemaValues(env);
  let removed = 0;
  let filled = 0;
  let regenerated = 0;
  let parts = 0;
  for (const name of names) {
    const part = ctx.parts.get(name);
    if (!part || !part.isXml || !partDamaged(ctx, name)) continue;
    const row = rowOfPath(name);
    if (!row || !row.root) continue;
    if (typeof part.text === 'string' && part.text.length > PART_SIZE) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root || localName(root.name) !== row.root.name) continue;
    if (problemCount(table, values, tree) === 0) continue;
    const result = pruneTree(table, values, tree);
    let changed = result.removed + result.filled;
    if (problemCount(table, values, tree) > 0 && REGENERABLE.some((pattern) => pattern.test(name))) {
      const saved = serializeTree(tree);
      reset(root);
      const made = fillMissing(tree, table);
      if (problemCount(table, values, tree) === 0) {
        regenerated++;
        changed += 1 + made.added.length;
      } else {
        const back = parseTree(saved);
        tree.children = back.children;
        for (const child of tree.children) child.parent = tree;
      }
    }
    if (changed === 0) continue;
    touch(ctx, name);
    parts++;
    removed += result.removed;
    filled += result.filled;
  }
  if (removed > 0) addFinding(ctx, 'SCHEMA_PRUNED', null, { n: removed, parts });
  if (filled > 0) addFinding(ctx, 'SCHEMA_FILLED', null, { n: filled, parts });
  if (regenerated > 0) addFinding(ctx, 'PART_REGENERATED', null, { n: regenerated });
  return { checked: true, removed, filled, regenerated };
}
