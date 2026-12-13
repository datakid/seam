import { distance } from './ns-repair.js';
import { fitPackageRootAttrs, fitRelationshipAttrs, fitRelationshipTypes, fitRelationshipIds, fitContentTypeEntries, partDamaged } from './opc-fit.js';
import { decodeEntities, getAttr, elementChildren, documentElement, localName, prefixOf, parseTree, serializeTree, createElement, removeNode, setAttr, removeAttr } from './xml-repair.js';
import { encodeUtf8 } from './xml-clean.js';
import { finding } from './report.js';
import { REL_NS, REL_NS_STRICT, isMainRelType, CT_MAIN, CT_DEFAULTS, CT_NS, PKG_REL_NS, REL_OFFICE_DOC, REL_CORE, REL_EXT } from './constants.js';
import { overrideTypeFor, rowsOfRelType } from './registry.js';

export function dirName(path) {
  const at = path.lastIndexOf('/');
  return at === -1 ? '' : path.slice(0, at);
}

export function decodePartName(name) {
  return name.split('/').map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }).join('/');
}

export function encodePartName(name) {
  return name.split('/').map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
}

function overridePartName(node) {
  return decodePartName(normalizePartPath(getAttr(node, 'PartName') || ''));
}

export function normalizePartPath(path) {
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

export function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

export function resolveTarget(source, target) {
  const cleaned = safeDecode(decodeEntities(target)).split('\\').join('/');
  if (cleaned.startsWith('/')) return normalizePartPath(cleaned);
  const base = source === '' ? '' : dirName(source);
  return normalizePartPath(base === '' ? cleaned : `${base}/${cleaned}`);
}

export function relsPathFor(source) {
  if (source === '') return '_rels/.rels';
  const dir = dirName(source);
  const file = source.slice(dir.length + (dir === '' ? 0 : 1));
  return dir === '' ? `_rels/${file}.rels` : `${dir}/_rels/${file}.rels`;
}

export function sourceOfRels(relsPath) {
  if (relsPath === '_rels/.rels') return '';
  const at = relsPath.lastIndexOf('/_rels/');
  if (at !== -1 && relsPath.endsWith('.rels')) {
    return `${relsPath.slice(0, at)}/${relsPath.slice(at + 7, -5)}`;
  }
  if (relsPath.startsWith('_rels/') && relsPath.endsWith('.rels')) return relsPath.slice(6, -5);
  return null;
}

export function isRelsPath(path) {
  return path.toLowerCase().endsWith('.rels');
}

export function isXmlPath(path) {
  const lower = path.toLowerCase();
  return lower.endsWith('.xml') || lower.endsWith('.rels') || lower.endsWith('.vml');
}

export function extensionOf(path) {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  return dot === -1 ? '' : file.slice(dot + 1).toLowerCase();
}

export class PartIndex {
  constructor(names) {
    this.map = new Map();
    for (const name of names) this.map.set(name.toLowerCase(), name);
  }

  has(path) {
    return this.map.has(path.toLowerCase());
  }

  canonical(path) {
    return this.map.get(path.toLowerCase()) || null;
  }

  add(path) {
    this.map.set(path.toLowerCase(), path);
  }

  remove(path) {
    this.map.delete(path.toLowerCase());
  }

  names() {
    return Array.from(this.map.values());
  }
}

export function readRelationships(tree) {
  const root = documentElement(tree);
  if (!root || localName(root.name) !== 'Relationships') return [];
  return elementChildren(root, 'Relationship').map((node) => ({
    node,
    id: getAttr(node, 'Id'),
    type: getAttr(node, 'Type') || '',
    target: getAttr(node, 'Target') || '',
    external: (getAttr(node, 'TargetMode') || '').toLowerCase() === 'external'
  }));
}

export function readContentTypes(tree) {
  const defaults = new Map();
  const overrides = new Map();
  const root = documentElement(tree);
  if (!root || localName(root.name) !== 'Types') return { defaults, overrides, root: null };
  for (const node of elementChildren(root, 'Default')) {
    const ext = getAttr(node, 'Extension');
    const type = getAttr(node, 'ContentType');
    if (ext && type) defaults.set(ext.toLowerCase(), type);
  }
  for (const node of elementChildren(root, 'Override')) {
    const name = getAttr(node, 'PartName');
    const type = getAttr(node, 'ContentType');
    if (name && type) overrides.set(decodePartName(normalizePartPath(name)).toLowerCase(), type);
  }
  return { defaults, overrides, root };
}

export function contentTypeOf(path, ct) {
  const override = ct.overrides.get(path.toLowerCase());
  if (override) return override;
  return ct.defaults.get(extensionOf(path)) || null;
}

export function relPrefixSet(rootEl) {
  const set = new Set();
  if (rootEl) {
    for (const [name, value] of rootEl.attrs) {
      if (name.startsWith('xmlns:') && [REL_NS, REL_NS_STRICT].includes(decodeEntities(value))) set.add(name.slice(6));
    }
  }
  if (set.size === 0) set.add('r');
  return set;
}

export function relAttr(node, prefixes, local = 'id') {
  for (const [name, value] of node.attrs) {
    const prefix = prefixOf(name);
    if (prefix && prefixes.has(prefix) && localName(name) === local) return decodeEntities(value);
  }
  return null;
}


const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function addFinding(ctx, code, part, data) {
  ctx.findings.push(finding(code, part || null, data || {}));
}

export function getTree(ctx, name) {
  const part = ctx.parts.get(name);
  if (!part || part.text === null || part.text === undefined) return null;
  if (!ctx.trees.has(name)) ctx.trees.set(name, parseTree(part.text));
  return ctx.trees.get(name);
}

export function touch(ctx, name) {
  ctx.dirty.add(name);
  ctx.changed = true;
}

export function flushTrees(ctx) {
  for (const name of ctx.dirty) {
    const part = ctx.parts.get(name);
    const tree = ctx.trees.get(name);
    if (part && tree) {
      part.text = serializeTree(tree);
      part.changed = true;
    }
  }
  ctx.dirty.clear();
}

export function setText(ctx, name, text) {
  const part = ctx.parts.get(name);
  part.text = text;
  part.changed = true;
  ctx.trees.delete(name);
  ctx.dirty.delete(name);
  ctx.changed = true;
}

export function addPart(ctx, name, text, mtime = null) {
  ctx.parts.set(name, { name, bytes: encodeUtf8(text), text, isXml: true, changed: true, state: 'ok', mtime, raw: null, repairedXml: false });
  ctx.index.add(name);
  ctx.changed = true;
}

export function outputParts(ctx) {
  const parts = [];
  for (const part of ctx.parts.values()) {
    parts.push({ name: part.name, data: part.isXml && part.changed ? encodeUtf8(part.text) : part.bytes, mtime: part.mtime });
  }
  return parts;
}

export function removePart(ctx, name) {
  ctx.parts.delete(name);
  ctx.index.remove(name);
  ctx.trees.delete(name);
  ctx.dirty.delete(name);
  ctx.changed = true;
}

export function referencedParts(ctx) {
  const out = new Map();
  for (const name of ctx.index.names()) {
    if (!isRelsPath(name)) continue;
    const source = sourceOfRels(name);
    if (source === null) continue;
    const tree = getTree(ctx, name);
    if (!tree) continue;
    for (const rel of readRelationships(tree)) {
      if (rel.external || !rel.target) continue;
      const target = resolveTarget(source, rel.target);
      out.set(target.toLowerCase(), target);
    }
  }
  return out;
}

export function renamePart(ctx, from, to) {
  const part = ctx.parts.get(from);
  ctx.parts.delete(from);
  part.name = to;
  part.changed = true;
  ctx.parts.set(to, part);
  ctx.index.remove(from);
  ctx.index.add(to);
  if (ctx.trees.has(from)) {
    ctx.trees.set(to, ctx.trees.get(from));
    ctx.trees.delete(from);
  }
  if (ctx.dirty.has(from)) {
    ctx.dirty.delete(from);
    ctx.dirty.add(to);
  }
  if (ctx.main === from) ctx.main = to;
  ctx.changed = true;
}

function spellingVotes(ctx) {
  const votes = new Map();
  const vote = (path) => {
    if (!path) return;
    const key = path.toLowerCase();
    const row = votes.get(key) || new Map();
    row.set(path, (row.get(path) || 0) + 1);
    votes.set(key, row);
  };
  for (const name of ctx.index.names()) {
    if (!isRelsPath(name)) continue;
    const source = sourceOfRels(name);
    if (source === null) continue;
    const tree = getTree(ctx, name);
    if (!tree) continue;
    for (const rel of readRelationships(tree)) {
      if (rel.external || !rel.target) continue;
      vote(resolveTarget(source, rel.target));
    }
  }
  const types = ctx.index.canonical('[Content_Types].xml');
  const tree = types ? getTree(ctx, types) : null;
  const ct = tree ? readContentTypes(tree) : null;
  if (ct && ct.root) for (const node of elementChildren(ct.root, 'Override')) vote(overridePartName(node));
  return votes;
}

const INVALID_PART_NAME = /[\u0000-\u001f\u007f\ufffd?#\\]/;

export function dropInvalidPartNames(ctx) {
  for (const name of ctx.index.names()) {
    if (name === '[Content_Types].xml' || !INVALID_PART_NAME.test(name)) continue;
    removePart(ctx, name);
    addFinding(ctx, 'ZIP_PATH_DROPPED', name.replace(/[\u0000-\u001f\u007f]/g, '?'), {});
  }
}

function singleLetterApart(a, b) {
  if (a.length !== b.length) return false;
  let at = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (at !== -1) return false;
    at = i;
  }
  return at !== -1 && !(/[0-9]/.test(a[at]) && /[0-9]/.test(b[at]));
}

export function dropPartCopies(ctx) {
  const referenced = referencedParts(ctx);
  const names = ctx.index.names().filter((name) => name !== '[Content_Types].xml' && !isRelsPath(name));
  let removed = 0;
  const shapeOf = (name) => `${name.slice(0, name.lastIndexOf('/') + 1)}|${name.toLowerCase().length}`;
  const referencedByShape = new Map();
  for (const other of names) {
    if (!referenced.has(other.toLowerCase())) continue;
    const key = shapeOf(other);
    if (!referencedByShape.has(key)) referencedByShape.set(key, []);
    referencedByShape.get(key).push(other);
  }
  for (const name of names) {
    if (referenced.has(name.toLowerCase()) || name === ctx.main) continue;
    const twin = (referencedByShape.get(shapeOf(name)) || []).find((other) => other !== name && singleLetterApart(other.toLowerCase(), name.toLowerCase()));
    if (!twin) continue;
    removePart(ctx, name);
    removed++;
    const own = relsPathFor(name);
    if (!ctx.index.has(own)) continue;
    removePart(ctx, own);
    addFinding(ctx, 'REL_FILE_REMOVED', own);
  }
  if (removed === 0) return;
  const earlier = ctx.findings.findIndex((f) => f.code === 'PART_COPY_REMOVED');
  if (earlier !== -1) removed += ctx.findings.splice(earlier, 1)[0].data.n;
  addFinding(ctx, 'PART_COPY_REMOVED', null, { n: removed });
}

export function reconcilePartNames(ctx) {
  if (ctx.strictIntact) return;
  const votes = spellingVotes(ctx);
  const renamed = [];
  for (const name of ctx.index.names()) {
    if (name === '[Content_Types].xml' || isRelsPath(name)) continue;
    const row = votes.get(name.toLowerCase());
    if (!row || row.has(name)) continue;
    const wanted = Array.from(row.entries()).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    renamePart(ctx, name, wanted);
    renamed.push(wanted);
  }
  if (renamed.length > 0) addFinding(ctx, 'PART_NAME_CASE_FIXED', renamed[0], { n: renamed.length });
}

export function relativeTarget(source, target) {
  const from = source === '' ? [] : dirName(source).split('/').filter(Boolean);
  const to = target.split('/');
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  const up = from.length - common;
  return [...Array(up).fill('..'), ...to.slice(common)].join('/');
}

export function nextSeamId(used) {
  let n = 1;
  while (used.has(`rIdSeam${n}`)) n++;
  const id = `rIdSeam${n}`;
  used.add(id);
  return id;
}

export function newRelationshipsText(list) {
  const items = list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('');
  return `${DECL}<Relationships xmlns="${PKG_REL_NS}">${items}</Relationships>`;
}

export function relsTreeFor(ctx, source) {
  const path = relsPathFor(source);
  const canonical = ctx.index.canonical(path);
  return canonical ? { path: canonical, tree: getTree(ctx, canonical) } : { path, tree: null };
}

export function definedRelIds(ctx, source) {
  const { tree } = relsTreeFor(ctx, source);
  const ids = new Set();
  if (tree) for (const rel of readRelationships(tree)) if (rel.id) ids.add(rel.id);
  return ids;
}

export function addRelationship(ctx, source, type, targetPart, wantedId = null) {
  const { path, tree } = relsTreeFor(ctx, source);
  const target = relativeTarget(source, targetPart);
  if (!tree) {
    const first = wantedId || 'rIdSeam1';
    addPart(ctx, path, newRelationshipsText([[first, type, target]]));
    return first;
  }
  const root = documentElement(tree);
  const used = new Set(readRelationships(tree).map((rel) => rel.id));
  const id = wantedId && !used.has(wantedId) ? wantedId : nextSeamId(used);
  const node = createElement('Relationship', [['Id', id], ['Type', type], ['Target', target]]);
  node.parent = root;
  root.children.push(node);
  touch(ctx, path);
  return id;
}

export function repairRootRels(ctx) {
  const mainPath = ctx.main;
  const canonical = ctx.index.canonical('_rels/.rels');
  const tree = canonical ? getTree(ctx, canonical) : null;
  if (!tree || !documentElement(tree) || localName(documentElement(tree).name) !== 'Relationships') {
    const list = [['rId1', REL_OFFICE_DOC, mainPath]];
    let n = 2;
    if (ctx.index.has('docProps/core.xml')) list.push([`rId${n++}`, REL_CORE, 'docProps/core.xml']);
    if (ctx.index.has('docProps/app.xml')) list.push([`rId${n++}`, REL_EXT, 'docProps/app.xml']);
    if (canonical) removePart(ctx, canonical);
    addPart(ctx, '_rels/.rels', newRelationshipsText(list));
    addFinding(ctx, 'ROOT_RELS_REBUILT', '_rels/.rels');
    return;
  }
  const rels = readRelationships(tree);
  const official = rels.filter((rel) => isMainRelType(rel.type) && !rel.external);
  const good = official.find((rel) => resolveTarget('', rel.target).toLowerCase() === mainPath.toLowerCase());
  if (good) return;
  const root = documentElement(tree);
  if (official.length > 0) {
    setAttr(official[0].node, 'Target', mainPath);
    for (const extra of official.slice(1)) removeNode(extra.node);
  } else {
    const pointing = rels.filter((rel) => !rel.external && rel.target && resolveTarget('', rel.target).toLowerCase() === mainPath.toLowerCase());
    if (pointing.length > 0) {
      setAttr(pointing[0].node, 'Type', REL_OFFICE_DOC);
      for (const extra of pointing.slice(1)) removeNode(extra.node);
    } else {
      const used = new Set(rels.map((rel) => rel.id));
      const node = createElement('Relationship', [['Id', nextSeamId(used)], ['Type', REL_OFFICE_DOC], ['Target', mainPath]]);
      node.parent = root;
      root.children.push(node);
    }
  }
  touch(ctx, canonical);
  addFinding(ctx, 'ROOT_RELS_FIXED', canonical);
}

function referencedIn(ctx, source, id) {
  if (source === '') return false;
  const canonical = ctx.index.canonical(source);
  const part = canonical ? ctx.parts.get(canonical) : null;
  if (!part || typeof part.text !== 'string') return false;
  return part.text.includes(`"${id}"`);
}

function flattenRelationships(ctx, name, root) {
  let moved = 0;
  for (let at = 0; at < root.children.length; at++) {
    const parent = root.children[at];
    if (parent.type !== 'el' || localName(parent.name) !== 'Relationship') continue;
    const nested = elementChildren(parent);
    if (nested.length === 0) continue;
    for (const child of nested) removeNode(child);
    root.children.splice(at + 1, 0, ...nested);
    for (const child of nested) child.parent = root;
    parent.children = parent.children.filter((node) => node.type !== 'text' || node.raw.trim() === '');
    moved += nested.length;
  }
  if (moved > 0) addFinding(ctx, 'RELS_ELEMENT_FIXED', name, { n: moved });
  return moved;
}

function fixPackageRoot(ctx, name, root, namespace) {
  let n = 0;
  if (root.name.indexOf(':') === -1) {
    const at = root.attrs.findIndex(([attr]) => attr === 'xmlns');
    if (at === -1) {
      root.attrs.push(['xmlns', namespace]);
      n++;
    } else if (decodeEntities(root.attrs[at][1]) !== namespace) {
      root.attrs[at][1] = namespace;
      n++;
    }
  }
  if (partDamaged(ctx, name)) n += fitPackageRootAttrs(root);
  const kept = root.children.filter((child) => child.type !== 'text' || child.raw.trim() === '');
  if (kept.length !== root.children.length) {
    root.children = kept;
    n++;
  }
  if (n > 0) {
    touch(ctx, name);
    addFinding(ctx, 'XML_NAMESPACE_FIXED', name, { n });
  }
  return n;
}

export function repairRels(ctx) {
  for (const name of ctx.index.names()) {
    if (!isRelsPath(name)) continue;
    const source = sourceOfRels(name);
    if (source === null) continue;
    if (source !== '' && !ctx.index.has(source)) {
      removePart(ctx, name);
      addFinding(ctx, 'REL_FILE_REMOVED', name);
      continue;
    }
    const tree = getTree(ctx, name);
    if (!tree) continue;
    const relsRoot = documentElement(tree);
    if (relsRoot && localName(relsRoot.name) !== 'Relationships') {
      const colon = relsRoot.name.indexOf(':');
      relsRoot.name = `${colon === -1 ? '' : relsRoot.name.slice(0, colon + 1)}Relationships`;
      touch(ctx, name);
      addFinding(ctx, 'RELS_ROOT_FIXED', name);
    }
    if (relsRoot) fixPackageRoot(ctx, name, relsRoot, PKG_REL_NS);
    for (let round = 0; relsRoot && round < 4; round++) {
      const moved = flattenRelationships(ctx, name, relsRoot);
      if (moved > 0) touch(ctx, name);
      let corrected = 0;
      for (const child of elementChildren(relsRoot)) {
        if (localName(child.name) === 'Relationship') continue;
        if (getAttr(child, 'Target') !== null && getAttr(child, 'Type') !== null) {
          const colon = child.name.indexOf(':');
          child.name = `${colon === -1 ? '' : child.name.slice(0, colon + 1)}Relationship`;
        } else {
          removeNode(child);
        }
        corrected++;
      }
      if (corrected > 0) {
        touch(ctx, name);
        addFinding(ctx, 'RELS_ELEMENT_FIXED', name, { n: corrected });
      }
      if (moved + corrected === 0) break;
    }
    const damagedRels = Boolean(relsRoot) && partDamaged(ctx, name);
    if (damagedRels) {
      const valuesFixed = fitRelationshipAttrs(relsRoot) + fitRelationshipTypes(relsRoot, (target) => resolveTarget(source, target)) + fitRelationshipIds(relsRoot);
      if (valuesFixed > 0) {
        touch(ctx, name);
        addFinding(ctx, 'RELS_VALUES_FIXED', name, { n: valuesFixed });
      }
    }
    const rels = readRelationships(tree);
    const removed = [];
    for (const rel of rels) {
      if (!rel.id || !rel.target || (damagedRels && !rel.type)) {
        removed.push(rel.target || '(none)');
        removeNode(rel.node);
        continue;
      }
      if (rel.external || rel.target === 'NULL') continue;
      if (!ctx.index.has(resolveTarget(source, rel.target))) {
        removed.push(rel.target);
        removeNode(rel.node);
        if (rel.id) {
          if (!ctx.removedRels.has(source)) ctx.removedRels.set(source, new Set());
          ctx.removedRels.get(source).add(rel.id);
        }
      }
    }
    if (removed.length > 0) {
      touch(ctx, name);
      addFinding(ctx, 'REL_REMOVED', name, { n: removed.length, targets: removed });
    }
    const alive = readRelationships(tree);
    const seen = new Set();
    const used = new Set(alive.map((rel) => rel.id));
    let renamed = 0;
    let dropped = 0;
    for (const rel of alive) {
      if (!seen.has(rel.id)) {
        seen.add(rel.id);
        continue;
      }
      if (!referencedIn(ctx, source, rel.id)) {
        setAttr(rel.node, 'Id', nextSeamId(used));
        renamed++;
      } else {
        removeNode(rel.node);
        dropped++;
      }
    }
    if (renamed > 0 || dropped > 0) touch(ctx, name);
    if (renamed > 0) addFinding(ctx, 'REL_ID_RENAMED', name, { n: renamed });
    if (dropped > 0) addFinding(ctx, 'REL_DUPLICATE_DROPPED', name, { n: dropped });
  }
}

function tableType(name) {
  return overrideTypeFor(name);
}

function buildTypes(ctx) {
  const exts = new Set(['rels', 'xml']);
  for (const part of ctx.parts.values()) {
    if (!isXmlPath(part.name) || part.name.toLowerCase().endsWith('.vml')) {
      const ext = extensionOf(part.name);
      if (ext && CT_DEFAULTS[ext] && tableType(part.name) === null) exts.add(ext);
    }
  }
  const defaults = Array.from(exts).map((ext) => `<Default Extension="${ext}" ContentType="${CT_DEFAULTS[ext]}"/>`).join('');
  const typed = new Map();
  for (const name of ctx.index.names()) {
    if (name === ctx.main || name === '[Content_Types].xml') continue;
    const type = tableType(name);
    if (type) typed.set(name.toLowerCase(), { name, type });
  }
  for (const { part, row } of relationshipTypedParts(ctx).values()) typed.set(part.toLowerCase(), { name: part, type: row.contentType });
  const overrides = [`<Override PartName="/${encodePartName(ctx.main)}" ContentType="${CT_MAIN[ctx.format.key]}"/>`];
  for (const { name, type } of typed.values()) overrides.push(`<Override PartName="/${encodePartName(name)}" ContentType="${type}"/>`);
  return `${DECL}<Types xmlns="${CT_NS}">${defaults}${overrides.join('')}</Types>`;
}

const MEDIA_TOKEN = "[A-Za-z0-9!#$&^_.+-]+";
const CONTENT_TYPE_PATTERN = new RegExp(`^${MEDIA_TOKEN}/${MEDIA_TOKEN}(\\s*;\\s*${MEDIA_TOKEN}=("[^"]*"|[^\\s;"]+))*$`);
const EXTENSION_PATTERN = /^[A-Za-z0-9_~%+@!$&'()*,;:=-]+$/;

export function isValidContentType(value) {
  return typeof value === 'string' && CONTENT_TYPE_PATTERN.test(value);
}

export function isValidExtension(value) {
  return typeof value === 'string' && EXTENSION_PATTERN.test(value);
}

export function isValidPartName(value) {
  return typeof value === 'string' && /^\/[^\s"<>\\]+$/.test(value) && !value.includes('//') && !value.endsWith('/');
}

function cleanContentTypeEntries(root) {
  let cleaned = 0;
  const seen = { Default: new Set(), Override: new Set() };
  for (const node of elementChildren(root)) {
    const kind = localName(node.name);
    const allowed = kind === 'Default' ? ['Extension', 'ContentType'] : kind === 'Override' ? ['PartName', 'ContentType'] : null;
    if (!allowed) {
      removeNode(node);
      cleaned++;
      continue;
    }
    const key = getAttr(node, allowed[0]);
    const type = getAttr(node, 'ContentType');
    const keyOk = kind === 'Default' ? isValidExtension(key) : isValidPartName(key);
    const identity = keyOk ? key.toLowerCase() : null;
    if (!keyOk || !isValidContentType(type) || seen[kind].has(identity)) {
      removeNode(node);
      cleaned++;
      continue;
    }
    seen[kind].add(identity);
    let stripped = false;
    for (const pair of [...node.attrs]) {
      if (!allowed.includes(pair[0]) && !pair[0].startsWith('xmlns')) {
        removeAttr(node, pair[0]);
        stripped = true;
      }
    }
    if (stripped) cleaned++;
  }
  return cleaned;
}

function relationshipTypedParts(ctx) {
  const found = new Map();
  const family = ctx.format.family;
  for (const relsName of ctx.index.names()) {
    if (!isRelsPath(relsName)) continue;
    const source = sourceOfRels(relsName);
    if (source === null || (source !== '' && !ctx.index.has(source))) continue;
    const tree = getTree(ctx, relsName);
    if (!tree) continue;
    for (const rel of readRelationships(tree)) {
      if (!rel.id || !rel.target || rel.external || rel.target === 'NULL') continue;
      const target = resolveTarget(source, rel.target);
      if (!ctx.index.has(target) || target === ctx.main) continue;
      const rows = rowsOfRelType(rel.type);
      const row = rows.find((candidate) => candidate.family === family) || rows.find((candidate) => candidate.family === 'shared');
      if (!row || row.main || !row.contentType || row.contentType === CT_DEFAULTS.xml || row.kind === 'relationships') continue;
      const key = target.toLowerCase();
      if (!found.has(key)) found.set(key, { part: ctx.index.canonical(target) || target, row });
    }
  }
  return found;
}

function removeContentTypesCopies(ctx, keep) {
  let copies = 0;
  for (const other of ctx.index.names()) {
    if (other === keep || !(distance(other.toLowerCase(), '[content_types].xml', 2) <= 2)) continue;
    removePart(ctx, other);
    copies++;
  }
  return copies;
}

export function repairContentTypes(ctx, silentParts) {
  const name = '[Content_Types].xml';
  const canonical = ctx.index.canonical(name);
  let tree = canonical ? getTree(ctx, canonical) : null;
  let ct = tree ? readContentTypes(tree) : null;
  if (!ct || !ct.root) {
    if (canonical) removePart(ctx, canonical);
    const dropped = removeContentTypesCopies(ctx, name);
    addPart(ctx, name, buildTypes(ctx));
    addFinding(ctx, 'CT_REBUILT', name);
    if (dropped > 0) addFinding(ctx, 'CT_COPY_REMOVED', name, { n: dropped });
    return;
  }
  const root = ct.root;
  let changed = false;
  const copies = removeContentTypesCopies(ctx, canonical);
  if (copies > 0) {
    addFinding(ctx, 'CT_COPY_REMOVED', canonical, { n: copies });
    changed = true;
  }
  if (fixPackageRoot(ctx, canonical, root, CT_NS) > 0) changed = true;
  if (partDamaged(ctx, canonical)) {
    const valuesFixed = fitContentTypeEntries(root);
    if (valuesFixed > 0) {
      changed = true;
      addFinding(ctx, 'CT_VALUES_FIXED', name, { n: valuesFixed });
    }
  }
  const cleanedEntries = cleanContentTypeEntries(root);
  if (cleanedEntries > 0) {
    changed = true;
    ct = readContentTypes(tree);
    addFinding(ctx, 'CT_ENTRIES_CLEANED', name, { n: cleanedEntries });
  }
  const append = (node) => {
    node.parent = root;
    root.children.push(node);
    changed = true;
  };

  const mainKey = ctx.main.toLowerCase();
  const wantMain = CT_MAIN[ctx.format.key];
  const mainOverrideNode = elementChildren(root, 'Override').find((node) => overridePartName(node).toLowerCase() === mainKey);
  let addedOverrides = 0;
  if (!mainOverrideNode) {
    if (contentTypeOf(ctx.main, ct) !== wantMain) {
      append(createElement('Override', [['PartName', `/${encodePartName(ctx.main)}`], ['ContentType', wantMain]]));
      addedOverrides++;
    }
  } else if (getAttr(mainOverrideNode, 'ContentType') !== wantMain) {
    setAttr(mainOverrideNode, 'ContentType', wantMain);
    changed = true;
    addFinding(ctx, 'CT_MAIN_FIXED', name, { type: wantMain });
  }

  const removedNames = [];
  for (const node of elementChildren(root, 'Override')) {
    const partName = overridePartName(node);
    if (!partName || !ctx.index.has(partName)) {
      removeNode(node);
      changed = true;
      if (!silentParts.has(partName.toLowerCase())) removedNames.push(partName);
    }
  }
  if (removedNames.length > 0) addFinding(ctx, 'CT_OVERRIDE_REMOVED', name, { n: removedNames.length });

  ct = readContentTypes(tree);
  for (const partName of ctx.index.names()) {
    if (partName === '[Content_Types].xml' || partName === ctx.main) continue;
    const wanted = tableType(partName);
    if (!wanted) continue;
    const effective = contentTypeOf(partName, ct);
    if (effective === null || effective === CT_DEFAULTS.xml) {
      append(createElement('Override', [['PartName', `/${encodePartName(partName)}`], ['ContentType', wanted]]));
      ct.overrides.set(partName.toLowerCase(), wanted);
      addedOverrides++;
    }
  }
  let fixedOverrides = 0;
  for (const { part, row } of relationshipTypedParts(ctx).values()) {
    const effective = contentTypeOf(part, ct);
    if (effective && effective.toLowerCase() === row.contentType.toLowerCase()) continue;
    if (effective && row.contentTypeAlt.some((alt) => alt.toLowerCase() === effective.toLowerCase())) continue;
    const key = part.toLowerCase();
    const node = elementChildren(root, 'Override').find((candidate) => overridePartName(candidate).toLowerCase() === key);
    if (node) {
      setAttr(node, 'ContentType', row.contentType);
      changed = true;
    } else {
      append(createElement('Override', [['PartName', `/${encodePartName(part)}`], ['ContentType', row.contentType]]));
    }
    ct.overrides.set(key, row.contentType);
    if (effective === null || effective === CT_DEFAULTS.xml) addedOverrides++;
    else fixedOverrides++;
  }
  if (addedOverrides > 0) addFinding(ctx, 'CT_OVERRIDE_ADDED', name, { n: addedOverrides });
  if (fixedOverrides > 0) addFinding(ctx, 'CT_OVERRIDE_FIXED', name, { n: fixedOverrides });

  const firstOverride = elementChildren(root, 'Override')[0];
  const insertDefault = (ext, type) => {
    const node = createElement('Default', [['Extension', ext], ['ContentType', type]]);
    node.parent = root;
    const at = firstOverride ? root.children.indexOf(firstOverride) : root.children.length;
    root.children.splice(at, 0, node);
    ct.defaults.set(ext, type);
    changed = true;
    addFinding(ctx, 'CT_DEFAULT_ADDED', name, { ext });
  };
  const unknown = [];
  for (const partName of ctx.index.names()) {
    if (partName === '[Content_Types].xml') continue;
    if (contentTypeOf(partName, ct)) continue;
    const ext = extensionOf(partName);
    if (ext && CT_DEFAULTS[ext]) insertDefault(ext, CT_DEFAULTS[ext]);
    else unknown.push(partName);
  }
  for (const partName of unknown) addFinding(ctx, 'CT_UNKNOWN_PART', partName);

  if (changed) touch(ctx, canonical);
}

const GENERIC_TYPE = 'application/octet-stream';

export function typeUntypedParts(ctx) {
  const name = '[Content_Types].xml';
  const canonical = ctx.index.canonical(name);
  const tree = canonical ? getTree(ctx, canonical) : null;
  const ct = tree ? readContentTypes(tree) : null;
  if (!ct || !ct.root) return false;
  let typed = 0;
  for (const partName of ctx.index.names()) {
    if (partName === name || contentTypeOf(partName, ct)) continue;
    const node = createElement('Override', [['PartName', `/${encodePartName(partName)}`], ['ContentType', GENERIC_TYPE]]);
    node.parent = ct.root;
    ct.root.children.push(node);
    ct.overrides.set(partName.toLowerCase(), GENERIC_TYPE);
    const noted = ctx.findings.findIndex((f) => f.code === 'CT_UNKNOWN_PART' && f.part === partName);
    if (noted !== -1) ctx.findings.splice(noted, 1);
    addFinding(ctx, 'CT_PART_TYPED', partName, { type: GENERIC_TYPE });
    typed++;
  }
  if (typed > 0) touch(ctx, canonical);
  return typed > 0;
}

export function mainFolderOf(main) {
  return dirName(main);
}
