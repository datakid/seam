import { getTree, touch, addFinding, addPart, addRelationship, relsTreeFor, relPrefixSet, resolveTarget, readRelationships, referencedParts, mainFolderOf } from './package.js';
import { documentElement, elementChildren, createElement, localName, prefixOf } from './xml-repair.js';
import { REL_BASE, REL_NS } from './constants.js';

const CHARTSHEET_PART = /(^|\/)chartsheets\/[^/]+\.xml$/i;
const DRAWING_PART = /(^|\/)drawings\/drawing\d+\.xml$/i;
const AFTER_DRAWING = new Set(['legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'webPublishItems', 'extLst']);
const SPREADSHEET_DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const EMPTY_DRAWING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${SPREADSHEET_DRAWING_NS}" xmlns:a="${DRAWING_NS}"/>`;

function chartsheetsWithoutDrawing(ctx) {
  const found = [];
  for (const name of ctx.index.names()) {
    if (!CHARTSHEET_PART.test(name)) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root || localName(root.name) !== 'chartsheet') continue;
    if (elementChildren(root, 'drawing').length === 0) found.push({ name, root });
  }
  return found;
}

function linkedDrawing(ctx, name) {
  const { tree } = relsTreeFor(ctx, name);
  if (!tree) return null;
  for (const rel of readRelationships(tree)) {
    if (rel.external || !rel.id || !/\/drawing$/.test(rel.type)) continue;
    if (ctx.index.canonical(resolveTarget(name, rel.target))) return rel.id;
  }
  return null;
}

function orphanDrawings(ctx) {
  const used = referencedParts(ctx);
  const found = [];
  for (const name of ctx.index.names().sort()) {
    if (!DRAWING_PART.test(name) || used.has(name.toLowerCase())) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root || localName(root.name) !== 'wsDr') continue;
    const anchors = elementChildren(root);
    if (anchors.length === 0) found.push({ name, empty: true });
    else if (anchors.length === 1 && localName(anchors[0].name) === 'absoluteAnchor') found.push({ name, empty: false });
  }
  return found;
}

function freeDrawingName(ctx) {
  const folder = mainFolderOf(ctx.main);
  const base = folder ? `${folder}/drawings` : 'drawings';
  let n = 1;
  while (ctx.index.has(`${base}/drawing${n}.xml`)) n++;
  return `${base}/drawing${n}.xml`;
}

function addDrawingElement(root, id) {
  const prefixes = relPrefixSet(root);
  let idPrefix = [...prefixes][0];
  if (!root.attrs.some(([attr]) => attr === `xmlns:${idPrefix}`)) {
    idPrefix = 'r';
    root.attrs.push(['xmlns:r', REL_NS]);
  }
  const own = prefixOf(root.name);
  const node = createElement(own ? `${own}:drawing` : 'drawing', [[`${idPrefix}:id`, id]]);
  const before = root.children.find((child) => child.type === 'el' && AFTER_DRAWING.has(localName(child.name)));
  node.parent = root;
  if (before) root.children.splice(root.children.indexOf(before), 0, node);
  else root.children.push(node);
}

export function restoreChartsheetDrawings(ctx) {
  if (ctx.family !== 'xlsx') return 0;
  const lacking = chartsheetsWithoutDrawing(ctx);
  if (lacking.length === 0) return 0;
  const all = orphanDrawings(ctx);
  const orphans = all.length === 1 && lacking.length === 1 ? all : all.filter((orphan) => orphan.empty);
  let relinked = 0;
  let emptied = 0;
  for (const { name, root } of lacking) {
    let id = linkedDrawing(ctx, name);
    if (id !== null) {
      relinked++;
    } else {
      const orphan = orphans.shift();
      const target = orphan ? orphan.name : freeDrawingName(ctx);
      if (!ctx.index.has(target)) addPart(ctx, target, EMPTY_DRAWING);
      id = addRelationship(ctx, name, `${REL_BASE}drawing`, target);
      if (orphan && !orphan.empty) relinked++;
      else emptied++;
    }
    addDrawingElement(root, id);
    touch(ctx, name);
  }
  if (relinked > 0) addFinding(ctx, 'XLSX_CHARTSHEET_RELINKED', null, { n: relinked });
  if (emptied > 0) addFinding(ctx, 'XLSX_CHARTSHEET_EMPTIED', null, { n: emptied });
  return relinked + emptied;
}
