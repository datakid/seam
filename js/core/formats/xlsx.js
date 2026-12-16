import { getTree, touch, addFinding, definedRelIds, relsTreeFor, relPrefixSet, relAttr, resolveTarget, readRelationships, removePart, setText, mainFolderOf, isRelsPath, sourceOfRels } from '../package.js';
import { registerCheck } from '../tiers.js';
import { documentElement, localName, descendants, elementChildren, removeNode, setAttr, removeAttr, getAttr, scan, serializeTokens, decodeEntities } from '../xml-repair.js';

function sheetEntries(ctx, root, prefixes) {
  const sheetsEl = elementChildren(root, 'sheets')[0];
  if (!sheetsEl) return null;
  const { tree } = relsTreeFor(ctx, ctx.main);
  const rels = tree ? readRelationships(tree) : [];
  return {
    sheetsEl,
    rels,
    nodes: elementChildren(sheetsEl, 'sheet').map((node) => {
      const id = relAttr(node, prefixes);
      const rel = rels.find((r) => r.id === id && !r.external);
      const path = rel ? resolveTarget(ctx.main, rel.target) : null;
      const canonical = path ? ctx.index.canonical(path) : null;
      const part = canonical ? ctx.parts.get(canonical) : null;
      return { node, path: canonical || path, part: part && part.isXml ? part : null };
    })
  };
}

function countInvalidSharedRefs(text, total) {
  let bad = 0;
  let at = text.indexOf('t="s"');
  while (at !== -1) {
    const open = text.lastIndexOf('<', at);
    const gt = text.indexOf('>', at);
    if (open !== -1 && gt !== -1 && text.startsWith('<c', open) && /\s/.test(text[open + 2] || '') && text[gt - 1] !== '/') {
      const close = text.indexOf('</c>', gt);
      const vStart = text.indexOf('<v>', gt);
      if (vStart !== -1 && (close === -1 || vStart < close)) {
        const vEnd = text.indexOf('</v>', vStart);
        const value = vEnd === -1 ? '' : text.slice(vStart + 3, vEnd).trim();
        if (!/^\d+$/.test(value) || Number(value) >= total) bad++;
      } else if (close !== -1 && (vStart === -1 || vStart > close)) {
        bad++;
      }
    }
    at = text.indexOf('t="s"', at + 5);
  }
  return bad;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function valueRange(tokens, from) {
  let depth = 1;
  let vOpen = -1;
  let vClose = -1;
  let vSelf = -1;
  for (let j = from + 1; j < tokens.length && depth > 0; j++) {
    const u = tokens[j];
    if (u.t === 'open' && !u.self) {
      depth++;
      if (depth === 2 && localName(u.name) === 'v') vOpen = j;
    } else if (u.t === 'open' && u.self) {
      if (depth === 1 && localName(u.name) === 'v') vSelf = j;
    } else if (u.t === 'close') {
      depth--;
      if (depth === 1 && vOpen !== -1 && vClose === -1 && localName(u.name) === 'v') vClose = j;
    }
  }
  return { vOpen, vClose, vSelf };
}

function valueText(tokens, vOpen, vClose) {
  let value = '';
  for (let k = vOpen + 1; k < vClose; k++) if (tokens[k].t === 'text') value += tokens[k].raw;
  return decodeEntities(value).trim();
}

const MAX_COLUMN = 16384;
const MAX_ROW = 1048576;

function columnNumber(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

function hasInvalidReferences(text) {
  return /\sr="(?![A-Z]{1,3}[0-9]+")(?![0-9]+")/.test(text);
}

function fitReference(token, local, position, result) {
  const index = token.attrs.findIndex((a) => a[0] === 'r');
  const isRow = local === 'row';
  if (isRow) position.col = 0;
  if (index === -1) {
    if (isRow) position.row++;
    else position.col++;
    return;
  }
  const raw = decodeEntities(token.attrs[index][1]);
  if (isRow) {
    if (/^[0-9]+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= MAX_ROW) {
      position.row = Number(raw);
      return;
    }
    const lead = /^[0-9]+/.exec(raw);
    if (lead && Number(lead[0]) > position.row && Number(lead[0]) <= MAX_ROW) {
      token.attrs[index][1] = lead[0];
      position.row = Number(lead[0]);
      result.refsFitted++;
    } else {
      token.attrs.splice(index, 1);
      position.row++;
      result.refsDropped++;
    }
    return;
  }
  const whole = /^([A-Z]{1,3})([0-9]+)$/.exec(raw);
  if (whole && columnNumber(whole[1]) <= MAX_COLUMN && Number(whole[2]) >= 1 && Number(whole[2]) <= MAX_ROW) {
    position.col = columnNumber(whole[1]);
    return;
  }
  const lead = /^([A-Za-z]{1,3})([0-9]+)/.exec(raw);
  if (lead) {
    const column = columnNumber(lead[1]);
    const row = Number(lead[2]);
    if (column <= MAX_COLUMN && column > position.col && (position.row === 0 || row === position.row)) {
      token.attrs[index][1] = `${lead[1].toUpperCase()}${lead[2]}`;
      position.col = column;
      result.refsFitted++;
      return;
    }
  }
  token.attrs.splice(index, 1);
  position.col++;
  result.refsDropped++;
}

function editSheet(tokens, total, defined, prefixes, removeDimension) {
  const skip = new Uint8Array(tokens.length);
  const result = { cleared: 0, drawings: 0, dimension: false, refsFitted: 0, refsDropped: 0, values: 0 };
  const position = { row: 0, col: 0 };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t !== 'open') continue;
    const local = localName(t.name);
    if (local === 'row' || local === 'c') fitReference(t, local, position, result);
    if (local === 'c' && !t.self) {
      const typeAttr = t.attrs.find((a) => a[0] === 't');
      const type = typeAttr ? decodeEntities(typeAttr[1]) : 'n';
      if (type === 's' || type === 'n') {
        const { vOpen, vClose, vSelf } = valueRange(tokens, i);
        let invalid = false;
        if (type === 's') {
          if (vSelf !== -1) {
            invalid = true;
            skip[vSelf] = 1;
          } else if (vOpen !== -1 && vClose !== -1) {
            const value = valueText(tokens, vOpen, vClose);
            if (!/^\d+$/.test(value) || Number(value) >= total) {
              invalid = true;
              for (let k = vOpen; k <= vClose; k++) skip[k] = 1;
            }
          } else {
            invalid = true;
          }
          if (invalid) {
            t.attrs = t.attrs.filter((a) => a[0] !== 't');
            result.cleared++;
          }
        } else if (vOpen !== -1 && vClose !== -1) {
          const nested = tokens.slice(vOpen + 1, vClose).some((u) => u.t === 'open');
          const value = valueText(tokens, vOpen, vClose);
          if (nested || (value !== '' && !NUMBER.test(value))) {
            for (let k = vOpen; k <= vClose; k++) skip[k] = 1;
            result.values++;
          }
        }
      }
    } else if (local === 'dimension' && removeDimension) {
      skip[i] = 1;
      if (!t.self && tokens[i + 1] && tokens[i + 1].t === 'close') skip[i + 1] = 1;
      result.dimension = true;
    } else if (local === 'drawing' || local === 'legacyDrawing') {
      const id = relAttr(t, prefixes);
      if (id && !defined.has(id)) {
        skip[i] = 1;
        if (!t.self && tokens[i + 1] && tokens[i + 1].t === 'close') skip[i + 1] = 1;
        result.drawings++;
      }
    }
  }
  result.tokens = tokens.filter((_, idx) => !skip[idx]);
  return result;
}

function sstPathOf(ctx, rels) {
  const rel = rels.find((r) => r.type.endsWith('/sharedStrings') && !r.external);
  const path = rel ? resolveTarget(ctx.main, rel.target) : `${mainFolderOf(ctx.main)}/sharedStrings.xml`;
  return ctx.index.canonical(path);
}

function chartsheetLosesDrawing(ctx, entry) {
  const text = entry.part.text;
  if (typeof text !== 'string' || !/<(?:[A-Za-z0-9]+:)?chartsheet[\s>]/.test(text)) return false;
  const scanned = scan(text);
  const sheetRoot = scanned.tokens.find((t) => t.t === 'open');
  const sheetPrefixes = relPrefixSet(sheetRoot ? { attrs: sheetRoot.attrs } : null);
  return editSheet(scanned.tokens, 0, definedRelIds(ctx, entry.path), sheetPrefixes, false).drawings > 0;
}

function dropSheetPart(ctx, entry) {
  const { path: relsPath, tree: relsTree } = relsTreeFor(ctx, ctx.main);
  if (relsTree) {
    let touched = false;
    for (const rel of readRelationships(relsTree)) {
      if (!rel.external && rel.target && resolveTarget(ctx.main, rel.target).toLowerCase() === entry.path.toLowerCase()) {
        removeNode(rel.node);
        touched = true;
      }
    }
    if (touched) touch(ctx, relsPath);
  }
  const own = relsTreeFor(ctx, entry.path).path;
  const ownRels = own ? ctx.index.canonical(own) : null;
  if (ownRels) removePart(ctx, ownRels);
  removePart(ctx, entry.path);
  ctx.silentParts.add(entry.path.toLowerCase());
}

export function applyXlsx(ctx) {
  const tree = getTree(ctx, ctx.main);
  const root = tree ? documentElement(tree) : null;
  if (!root || localName(root.name) !== 'workbook') return { salvage: 'mainBroken' };
  const prefixes = relPrefixSet(root);
  const entries = sheetEntries(ctx, root, prefixes);
  if (!entries) return { salvage: 'noSheets' };
  let changed = false;

  const removed = new Set();
  const kept = [];
  const emptyCharts = new Set(entries.nodes.filter((entry) => entry.part && chartsheetLosesDrawing(ctx, entry)));
  if (emptyCharts.size === entries.nodes.filter((entry) => entry.part).length) emptyCharts.clear();
  entries.nodes.forEach((entry, index) => {
    if (!entry.part || emptyCharts.has(entry)) {
      removed.add(index);
      addFinding(ctx, 'XLSX_SHEET_REMOVED', entry.path || ctx.main, { name: getAttr(entry.node, 'name') || '' });
      removeNode(entry.node);
      if (entry.part) dropSheetPart(ctx, entry);
      changed = true;
    } else {
      kept.push({ ...entry, index });
    }
  });
  ctx.inventory.sheets = { expected: entries.nodes.length, recovered: kept.length };
  if (kept.length === 0) return { salvage: 'noSheets' };

  if (removed.size > 0) {
    for (const node of descendants(root, 'definedName')) {
      const raw = getAttr(node, 'localSheetId');
      if (raw === null) continue;
      const old = Number(raw);
      if (removed.has(old)) {
        removeNode(node);
      } else {
        const shift = Array.from(removed).filter((r) => r < old).length;
        if (shift > 0) setAttr(node, 'localSheetId', String(old - shift));
      }
    }
    for (const view of descendants(root, 'workbookView')) {
      for (const attr of ['activeTab', 'firstSheet']) {
        const raw = getAttr(view, attr);
        if (raw !== null && Number(raw) >= kept.length) setAttr(view, attr, '0');
      }
    }
    addFinding(ctx, 'XLSX_NAMES_ADJUSTED', ctx.main, { n: removed.size });
  }

  const seen = new Set();
  for (const entry of kept) {
    const original = getAttr(entry.node, 'name');
    if (original === null) continue;
    let name = original.length > 31 ? original.slice(0, 31) : original;
    if (seen.has(name.toLowerCase())) {
      let n = 2;
      let candidate;
      do {
        const suffix = ` (${n++})`;
        candidate = name.slice(0, 31 - suffix.length) + suffix;
      } while (seen.has(candidate.toLowerCase()));
      name = candidate;
    }
    seen.add(name.toLowerCase());
    if (name !== original) {
      setAttr(entry.node, 'name', name);
      addFinding(ctx, 'XLSX_SHEET_RENAMED', ctx.main, { from: original, to: name });
      changed = true;
    }
  }
  if (changed) touch(ctx, ctx.main);

  const sstPath = sstPathOf(ctx, entries.rels);
  let total = 0;
  if (sstPath) {
    const sstTree = getTree(ctx, sstPath);
    const sstRoot = sstTree ? documentElement(sstTree) : null;
    if (sstRoot) total = elementChildren(sstRoot, 'si').length;
  }

  for (const entry of kept) {
    const part = entry.part;
    const text = part.text;
    if (typeof text !== 'string') continue;
    const bad = text.includes('t="s"') ? countInvalidSharedRefs(text, total) : 0;
    const badRefs = hasInvalidReferences(text);
    const repaired = part.repairedXml || part.state === 'partial' || part.state === 'crcMismatch';
    const removeDimension = repaired || bad > 0;
    const hasDimension = text.includes('dimension');
    const hasDrawing = /<(?:[A-Za-z0-9]+:)?(?:legacyD|d)rawing[\s/>]/.test(text);
    if (bad === 0 && !badRefs && !hasDrawing && !(removeDimension && hasDimension)) continue;
    const scanned = scan(text);
    const sheetRoot = scanned.tokens.find((t) => t.t === 'open');
    const sheetPrefixes = relPrefixSet(sheetRoot ? { attrs: sheetRoot.attrs } : null);
    const defined = definedRelIds(ctx, entry.path);
    const edit = editSheet(scanned.tokens, total, defined, sheetPrefixes, removeDimension);
    if (edit.cleared === 0 && edit.drawings === 0 && !edit.dimension && edit.refsFitted === 0 && edit.refsDropped === 0 && edit.values === 0) continue;
    setText(ctx, entry.path, serializeTokens(edit.tokens));
    if (edit.cleared > 0) addFinding(ctx, 'XLSX_CELL_CLEARED', entry.path, { n: edit.cleared });
    if (edit.drawings > 0) addFinding(ctx, 'XLSX_DRAWING_REMOVED', entry.path, { n: edit.drawings });
    if (edit.refsFitted > 0) addFinding(ctx, 'XLSX_CELL_REF_FITTED', entry.path, { n: edit.refsFitted });
    if (edit.refsDropped > 0) addFinding(ctx, 'XLSX_CELL_REF_DROPPED', entry.path, { n: edit.refsDropped });
    if (edit.values > 0) addFinding(ctx, 'XLSX_VALUE_CLEARED', entry.path, { n: edit.values });
    if (edit.dimension) addFinding(ctx, 'XLSX_DIMENSION_REMOVED', entry.path);
  }
  return {};
}

export function normalizeXlsx(ctx) {
  const { path: relsPath, tree: relsTree } = relsTreeFor(ctx, ctx.main);
  const rels = relsTree ? readRelationships(relsTree) : [];
  const calcRel = rels.find((r) => r.type.endsWith('/calcChain') && !r.external);
  const calcPath = ctx.index.canonical(calcRel ? resolveTarget(ctx.main, calcRel.target) : `${mainFolderOf(ctx.main)}/calcChain.xml`);
  if (calcPath) {
    if (relsTree) {
      let touched = false;
      for (const rel of rels) {
        if (!rel.external && resolveTarget(ctx.main, rel.target).toLowerCase() === calcPath.toLowerCase()) {
          removeNode(rel.node);
          touched = true;
        }
      }
      if (touched) touch(ctx, relsPath);
    }
    removePart(ctx, calcPath);
    ctx.silentParts.add(calcPath.toLowerCase());
    addFinding(ctx, 'XLSX_CALCCHAIN_REMOVED', calcPath);
  }
  removePivotTables(ctx);
  clearStyleReferences(ctx, rels);
  const sstPath = sstPathOf(ctx, rels);
  if (sstPath) {
    const sstTree = getTree(ctx, sstPath);
    const sstRoot = sstTree ? documentElement(sstTree) : null;
    if (sstRoot) {
      const total = elementChildren(sstRoot, 'si').length;
      if (getAttr(sstRoot, 'uniqueCount') !== String(total) || getAttr(sstRoot, 'count') !== null) {
        setAttr(sstRoot, 'uniqueCount', String(total));
        removeAttr(sstRoot, 'count');
        touch(ctx, sstPath);
        addFinding(ctx, 'XLSX_SST_COUNTS', sstPath, { n: total });
      }
    }
  }
}

const SHEET_STYLE_RULES = [
  ['c', 's'],
  ['row', 's'],
  ['col', 'style']
];

const SHEET_FORMAT_RULES = [['cfRule', 'dxfId']];

const TABLE_FORMAT_RULES = [
  ['tableColumn', 'dataDxfId'],
  ['tableColumn', 'headerRowDxfId'],
  ['tableColumn', 'totalsRowDxfId'],
  ['table', 'dataDxfId'],
  ['table', 'headerRowDxfId'],
  ['table', 'totalsRowDxfId'],
  ['table', 'headerRowBorderDxfId'],
  ['table', 'tableBorderDxfId'],
  ['table', 'totalsRowBorderDxfId']
];

const PIVOT_FORMAT_RULES = [['format', 'dxfId']];

const VALUE_METADATA_RULES = [['c', 'vm']];

const CELL_METADATA_RULES = [['c', 'cm']];

const XF_RULES = [
  ['fontId', 'fonts'],
  ['fillId', 'fills'],
  ['borderId', 'borders']
];

function metadataLimits(ctx, rels) {
  const rel = rels.find((r) => r.type.endsWith('/sheetMetadata') && !r.external);
  if (!rel) return { value: 0, cell: 0 };
  const path = ctx.index.canonical(resolveTarget(ctx.main, rel.target));
  const tree = getTree(ctx, path);
  const root = tree ? documentElement(tree) : null;
  if (!root) return { value: null, cell: null };
  const size = (list) => {
    const node = elementChildren(root, list)[0];
    return node ? elementChildren(node, 'bk').length : 0;
  };
  return { value: size('valueMetadata'), cell: size('cellMetadata') };
}

function styleLimits(ctx, rels) {
  const stylesRel = rels.find((r) => r.type.endsWith('/styles') && !r.external);
  const path = stylesRel ? ctx.index.canonical(resolveTarget(ctx.main, stylesRel.target)) : null;
  const tree = path ? getTree(ctx, path) : null;
  const root = tree ? documentElement(tree) : null;
  const size = (list, child) => {
    const node = root ? elementChildren(root, list)[0] : null;
    return node ? elementChildren(node, child).length : null;
  };
  const metadata = metadataLimits(ctx, rels);
  return {
    path,
    root,
    valueMetadata: metadata.value,
    cellMetadata: metadata.cell,
    cellXfs: size('cellXfs', 'xf') || 0,
    dxfs: size('dxfs', 'dxf') || 0,
    fonts: size('fonts', 'font'),
    fills: size('fills', 'fill'),
    borders: size('borders', 'border'),
    cellStyleXfs: size('cellStyleXfs', 'xf')
  };
}

function clearAttributes(text, rules, limit) {
  let cleared = 0;
  let edited = text;
  for (const [tag, attr] of rules) {
    const startTag = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}(?=[\\s/>])[^>]*>`, 'g');
    const attribute = new RegExp(`(\\s)${attr}="(\\d+)"`);
    edited = edited.replace(startTag, (match) => {
      const found = attribute.exec(match);
      if (!found || Number(found[2]) < limit) return match;
      cleared++;
      return match.replace(attribute, '');
    });
  }
  return { edited, cleared };
}

function removePhoneticFonts(text, limit) {
  let removed = 0;
  const edited = text.replace(/<(?:[A-Za-z0-9]+:)?phoneticPr(?=[\s/>])[^>]*?(?:\/>|><\/(?:[A-Za-z0-9]+:)?phoneticPr>)/g, (match) => {
    const id = /\sfontId="(\d+)"/.exec(match);
    if (!id || Number(id[1]) < limit) return match;
    removed++;
    return '';
  });
  return { edited, removed };
}

function scanFormatLists(ctx, limits, apply) {
  if (!limits.root) return 0;
  let found = 0;
  for (const listName of ['cellXfs', 'cellStyleXfs']) {
    const list = elementChildren(limits.root, listName)[0];
    if (!list) continue;
    for (const xf of elementChildren(list, 'xf')) {
      const rules = listName === 'cellXfs' ? [...XF_RULES, ['xfId', 'cellStyleXfs']] : XF_RULES;
      for (const [attr, key] of rules) {
        const limit = limits[key];
        const raw = getAttr(xf, attr);
        if (limit === null || raw === null || !/^\d+$/.test(raw) || Number(raw) < limit) continue;
        found++;
        if (apply) removeAttr(xf, attr);
      }
    }
  }
  if (apply && found > 0) {
    touch(ctx, limits.path);
    addFinding(ctx, 'XLSX_STYLE_INDEX_CLEARED', limits.path, { n: found });
  }
  return found;
}

function scanStyleIndexes(ctx, rels, apply) {
  const limits = styleLimits(ctx, rels);
  let total = scanFormatLists(ctx, limits, apply);
  for (const name of ctx.parts.keys()) {
    const sheet = /(^|\/)worksheets\/[^/]+\.xml$/i.test(name);
    const table = /(^|\/)tables\/[^/]+\.xml$/i.test(name);
    const pivot = /(^|\/)pivotTables\/[^/]+\.xml$/i.test(name);
    if (!sheet && !table && !pivot) continue;
    const part = ctx.parts.get(name);
    if (typeof part.text !== 'string') continue;
    let text = part.text;
    let styles = 0;
    let formats = 0;
    let metadata = 0;
    if (pivot) {
      const cleared = clearAttributes(text, PIVOT_FORMAT_RULES, limits.dxfs);
      formats = cleared.cleared;
      text = cleared.edited;
    } else if (sheet) {
      const cells = clearAttributes(text, SHEET_STYLE_RULES, limits.cellXfs);
      const conditional = clearAttributes(cells.edited, SHEET_FORMAT_RULES, limits.dxfs);
      styles = cells.cleared;
      formats = conditional.cleared;
      text = conditional.edited;
      const phonetic = removePhoneticFonts(text, limits.fonts !== null ? limits.fonts : 0);
      formats += phonetic.removed;
      text = phonetic.edited;
      for (const [rules, count] of [[VALUE_METADATA_RULES, limits.valueMetadata], [CELL_METADATA_RULES, limits.cellMetadata]]) {
        if (count === null) continue;
        const cleared = clearAttributes(text, rules, count + 1);
        metadata += cleared.cleared;
        text = cleared.edited;
      }
    } else {
      const columns = clearAttributes(text, TABLE_FORMAT_RULES, limits.dxfs);
      formats = columns.cleared;
      text = columns.edited;
    }
    total += styles + formats + metadata;
    if (!apply || styles + formats + metadata === 0) continue;
    setText(ctx, name, text);
    if (styles > 0) addFinding(ctx, 'XLSX_STYLE_CLEARED', name, { n: styles });
    if (formats > 0) addFinding(ctx, 'XLSX_STYLE_INDEX_CLEARED', name, { n: formats });
    if (metadata > 0) addFinding(ctx, 'XLSX_METADATA_INDEX_CLEARED', name, { n: metadata });
  }
  return total;
}

function clearStyleReferences(ctx, rels) {
  scanStyleIndexes(ctx, rels, true);
}

function orphanPivotTables(ctx) {
  const found = [];
  for (const name of ctx.index.names()) {
    if (!/(^|\/)pivotTables\/[^/]+\.xml$/i.test(name)) continue;
    const { tree } = relsTreeFor(ctx, name);
    const rels = tree ? readRelationships(tree) : [];
    const cache = rels.find((r) => r.type.endsWith('/pivotCacheDefinition') && !r.external && ctx.index.has(resolveTarget(name, r.target)));
    if (!cache) found.push(name);
  }
  return found;
}

function removePivotTables(ctx) {
  const orphans = orphanPivotTables(ctx);
  if (orphans.length === 0) return;
  const gone = new Set(orphans.map((name) => name.toLowerCase()));
  for (const relsPath of ctx.index.names()) {
    if (!isRelsPath(relsPath)) continue;
    const source = sourceOfRels(relsPath);
    const tree = source === null ? null : getTree(ctx, relsPath);
    if (!tree) continue;
    let touched = false;
    for (const rel of readRelationships(tree)) {
      if (!rel.external && rel.target && gone.has(resolveTarget(source, rel.target).toLowerCase())) {
        removeNode(rel.node);
        touched = true;
      }
    }
    if (touched) touch(ctx, relsPath);
  }
  for (const name of orphans) {
    const { path: relsPath } = relsTreeFor(ctx, name);
    const ownRels = relsPath ? ctx.index.canonical(relsPath) : null;
    if (ownRels) removePart(ctx, ownRels);
    removePart(ctx, name);
    ctx.silentParts.add(name.toLowerCase());
  }
  addFinding(ctx, 'XLSX_PIVOT_REMOVED', orphans[0], { n: orphans.length });
}

export function xlsxRulesClean(ctx) {
  if (ctx.family !== 'xlsx') return true;
  if (orphanPivotTables(ctx).length > 0) return false;
  const { tree } = relsTreeFor(ctx, ctx.main);
  const rels = tree ? readRelationships(tree) : [];
  return scanStyleIndexes(ctx, rels, false) === 0;
}

registerCheck('familyRules', xlsxRulesClean);
