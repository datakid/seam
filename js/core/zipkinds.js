import { writeZip } from './zip-write.js';
import { strictRead } from './zip-read.js';
import { decodeXml, encodeUtf8 } from './xml-clean.js';
import { documentElement, localName, elementChildren, getAttr, getAttrLocal, setAttr, removeNode, createElement, parseTree } from './xml-repair.js';
import { REL_OFFICE_DOC, REL_OFFICE_DOC_STRICT, REL_CORE, REL_EXT, CT_NS, XML_PART_LIMIT } from './constants.js';
import {
  PartIndex, isXmlPath, isRelsPath, resolveTarget, sourceOfRels, readRelationships, readContentTypes, contentTypeOf, relsPathFor,
  extensionOf, encodePartName, decodePartName, normalizePartPath, getTree, touch, flushTrees, addFinding, addPart, removePart,
  repairRels, newRelationshipsText, nextSeamId
} from './package.js';
import { checkWellFormed } from './verify.js';
import { tierFor, TIER_FAILED } from './tiers.js';
import { sentenceFor, countLoss, detectedLabel, baseName, finding } from './report.js';
import { buildInventory } from './inventory.js';
import { copy } from '../copy.js';

const REL_VISIO_DOC = 'http://schemas.microsoft.com/visio/2010/relationships/document';
const REL_CUSTOM = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties';
const REL_THUMBNAIL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail';
const MAIN_RELS = new Set([REL_OFFICE_DOC, REL_OFFICE_DOC_STRICT, REL_VISIO_DOC]);

const RELS_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';
const GENERIC_XML = 'application/xml';
const VML_TYPE = 'application/vnd.openxmlformats-officedocument.vmlDrawing';
const VBA_TYPE = 'application/vnd.ms-office.vbaProject';

const VISIO = 'application/vnd.ms-visio.';

export const ZIP_KINDS = {
  xlsb: { ext: 'xlsb', family: 'xlsb', main: 'xl/workbook.bin', relType: REL_OFFICE_DOC, type: 'application/vnd.ms-excel.sheet.binary.macroEnabled.main', mime: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12' },
  vsdx: { ext: 'vsdx', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}drawing.main+xml`, mime: `${VISIO}drawing` },
  vsdm: { ext: 'vsdm', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}drawing.macroEnabled.main+xml`, mime: `${VISIO}drawing.macroEnabled.12` },
  vssx: { ext: 'vssx', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}stencil.main+xml`, mime: `${VISIO}stencil` },
  vssm: { ext: 'vssm', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}stencil.macroEnabled.main+xml`, mime: `${VISIO}stencil.macroEnabled.12` },
  vstx: { ext: 'vstx', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}template.main+xml`, mime: `${VISIO}template` },
  vstm: { ext: 'vstm', family: 'visio', main: 'visio/document.xml', relType: REL_VISIO_DOC, type: `${VISIO}template.macroEnabled.main+xml`, mime: `${VISIO}template.macroEnabled.12` }
};

const KIND_BY_TYPE = new Map(Object.entries(ZIP_KINDS).map(([key, kind]) => [kind.type, key]));

const OFFICE_DOC_TYPES = 'application/vnd.openxmlformats-officedocument.';

const SHARED_PARTS = [
  [/^docProps\/core\.xml$/, 'application/vnd.openxmlformats-package.core-properties+xml'],
  [/^docProps\/app\.xml$/, `${OFFICE_DOC_TYPES}extended-properties+xml`],
  [/^docProps\/custom\.xml$/, `${OFFICE_DOC_TYPES}custom-properties+xml`],
  [/^(?:xl|visio)\/theme\/theme\d+\.xml$/, `${OFFICE_DOC_TYPES}theme+xml`]
];

const FAMILY_PARTS = {
  xlsb: [
    [/^xl\/worksheets\/sheet\d+\.bin$/, 'application/vnd.ms-excel.worksheet'],
    [/^xl\/worksheets\/binaryIndex\d+\.bin$/, 'application/vnd.ms-excel.binIndexWs'],
    [/^xl\/sharedStrings\.bin$/, 'application/vnd.ms-excel.sharedStrings'],
    [/^xl\/styles\.bin$/, 'application/vnd.ms-excel.styles'],
    [/^xl\/calcChain\.bin$/, 'application/vnd.ms-excel.calcChain'],
    [/^xl\/comments\d+\.bin$/, 'application/vnd.ms-excel.comments'],
    [/^xl\/externalLinks\/externalLink\d+\.bin$/, 'application/vnd.ms-excel.externalLink'],
    [/^xl\/metadata\.bin$/, 'application/vnd.ms-excel.sheetMetadata'],
    [/^xl\/printerSettings\/printerSettings\d+\.bin$/, `${OFFICE_DOC_TYPES}spreadsheetml.printerSettings`],
    [/^xl\/vbaProject\.bin$/, VBA_TYPE],
    [/^xl\/drawings\/drawing\d+\.xml$/, `${OFFICE_DOC_TYPES}drawing+xml`],
    [/^xl\/charts\/chart\d+\.xml$/, `${OFFICE_DOC_TYPES}drawingml.chart+xml`],
    [/^xl\/charts\/style\d+\.xml$/, 'application/vnd.ms-office.chartstyle+xml'],
    [/^xl\/charts\/colors\d+\.xml$/, 'application/vnd.ms-office.chartcolorstyle+xml']
  ],
  visio: [
    [/^visio\/masters\/masters\.xml$/, `${VISIO}masters+xml`],
    [/^visio\/masters\/master\d+\.xml$/, `${VISIO}master+xml`],
    [/^visio\/pages\/pages\.xml$/, `${VISIO}pages+xml`],
    [/^visio\/pages\/page\d+\.xml$/, `${VISIO}page+xml`],
    [/^visio\/windows\.xml$/, `${VISIO}windows+xml`]
  ]
};

const MEDIA_TYPES = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  tif: 'image/tiff',
  tiff: 'image/tiff'
};

const OPTIONAL_TARGET = /^docProps\/|\/theme\/|\/printerSettings\/|\/calcChain\.bin$/i;

function visioKeyOf(ctx, main) {
  const name = ctx.index.canonical('[Content_Types].xml');
  const tree = name ? getTree(ctx, name) : null;
  const ct = tree ? readContentTypes(tree) : null;
  const type = ct && ct.root ? contentTypeOf(main, ct) : null;
  if (type && KIND_BY_TYPE.has(type) && ZIP_KINDS[KIND_BY_TYPE.get(type)].family === 'visio') return KIND_BY_TYPE.get(type);
  if (ZIP_KINDS[ctx.inputExt] && ZIP_KINDS[ctx.inputExt].family === 'visio') return ctx.inputExt;
  return 'vsdx';
}

function mainFromRels(ctx) {
  const name = ctx.index.canonical('_rels/.rels');
  const tree = name ? getTree(ctx, name) : null;
  if (!tree) return null;
  const rel = readRelationships(tree).find((r) => MAIN_RELS.has(r.type) && !r.external);
  return rel ? ctx.index.canonical(resolveTarget('', rel.target)) : null;
}

export function detectZipKind(ctx) {
  let main = mainFromRels(ctx);
  if (!main) {
    if (ctx.index.canonical('visio/document.xml')) main = ctx.index.canonical('visio/document.xml');
    else if (!ctx.index.canonical('xl/workbook.xml') && ctx.index.canonical('xl/workbook.bin')) main = ctx.index.canonical('xl/workbook.bin');
  }
  if (!main) return null;
  const lower = main.toLowerCase();
  if (lower === ZIP_KINDS.xlsb.main) return { key: 'xlsb', main };
  if (lower === ZIP_KINDS.vsdx.main) return { key: visioKeyOf(ctx, main), main };
  return null;
}

function typeFor(name, kind) {
  if (isRelsPath(name)) return { as: 'default', ext: 'rels', type: RELS_TYPE };
  if (name.toLowerCase() === kind.main) return { as: 'override', type: kind.type };
  const hit = [...SHARED_PARTS, ...FAMILY_PARTS[kind.family]].find(([pattern]) => pattern.test(name));
  if (hit) return { as: 'override', type: hit[1] };
  const ext = extensionOf(name);
  if (MEDIA_TYPES[ext]) return { as: 'default', ext, type: MEDIA_TYPES[ext] };
  if (ext === 'vml') return { as: 'default', ext, type: VML_TYPE };
  if (ext === 'bin' && kind.family === 'visio' && /(^|\/)vbaProject\.bin$/i.test(name)) return { as: 'default', ext, type: VBA_TYPE };
  return null;
}

function typesText(defaults, overrides) {
  const items = [...defaults].map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`);
  for (const [name, type] of overrides) items.push(`<Override PartName="/${encodePartName(name)}" ContentType="${type}"/>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${CT_NS}">${items.join('')}</Types>`;
}

function rebuildTypes(ctx, kind) {
  const defaults = new Map([['rels', RELS_TYPE], ['xml', GENERIC_XML]]);
  const overrides = [];
  const unknown = [];
  if (kind.family === 'xlsb') defaults.set('bin', kind.type);
  for (const name of ctx.index.names()) {
    if (name === '[Content_Types].xml' || isRelsPath(name)) continue;
    if (kind.family === 'xlsb' && name.toLowerCase() === kind.main) continue;
    const found = typeFor(name, kind);
    if (found === null) unknown.push(name);
    else if (found.as === 'default') defaults.set(found.ext, found.type);
    else overrides.push([name, found.type]);
  }
  return { text: typesText(defaults, overrides), unknown };
}

function repairTypes(ctx, kind) {
  const name = '[Content_Types].xml';
  const canonical = ctx.index.canonical(name);
  const tree = canonical ? getTree(ctx, canonical) : null;
  const ct = tree ? readContentTypes(tree) : null;
  if (!ct || !ct.root) {
    const built = rebuildTypes(ctx, kind);
    if (built.unknown.length > 0) return { unknown: built.unknown };
    if (canonical) removePart(ctx, canonical);
    addPart(ctx, name, built.text);
    addFinding(ctx, 'CT_REBUILT', name);
    return { unknown: [] };
  }
  const root = ct.root;
  const append = (node) => {
    node.parent = root;
    root.children.push(node);
  };
  let fixed = false;
  let added = 0;
  let removed = 0;
  const unknown = [];
  const current = () => readContentTypes(tree);
  const mainNode = elementChildren(root, 'Override').find((node) => decodePartName(normalizePartPath(getAttr(node, 'PartName') || '')).toLowerCase() === kind.main);
  if (mainNode && getAttr(mainNode, 'ContentType') !== kind.type) {
    setAttr(mainNode, 'ContentType', kind.type);
    fixed = true;
    addFinding(ctx, 'CT_MAIN_FIXED', name, { type: kind.type });
  }
  for (const node of elementChildren(root, 'Override')) {
    const target = decodePartName(normalizePartPath(getAttr(node, 'PartName') || ''));
    if (!ctx.index.has(target)) {
      removeNode(node);
      removed++;
    }
  }
  let now = current();
  for (const part of ctx.index.names()) {
    if (part === name) continue;
    const have = contentTypeOf(part, now);
    const found = typeFor(part, kind);
    const generic = have !== null && have.toLowerCase() === GENERIC_XML && found !== null && found.as === 'override';
    if (part.toLowerCase() === kind.main ? have === kind.type : have && !generic) continue;
    if (found === null) {
      unknown.push(part);
      continue;
    }
    if (found.as === 'default') append(createElement('Default', [['Extension', found.ext], ['ContentType', found.type]]));
    else append(createElement('Override', [['PartName', `/${encodePartName(part)}`], ['ContentType', found.type]]));
    added++;
    now = current();
  }
  if (removed > 0) addFinding(ctx, 'CT_OVERRIDE_REMOVED', name, { n: removed });
  if (added > 0) addFinding(ctx, 'CT_OVERRIDE_ADDED', name, { n: added });
  if (added > 0 || removed > 0 || fixed) touch(ctx, canonical);
  return { unknown };
}

function repairRootRels(ctx, kind) {
  const name = '_rels/.rels';
  const canonical = ctx.index.canonical(name);
  const tree = canonical ? getTree(ctx, canonical) : null;
  const root = tree ? documentElement(tree) : null;
  if (!root || localName(root.name) !== 'Relationships') {
    const list = [['rId1', kind.relType, kind.main]];
    let n = 2;
    if (ctx.index.has('docProps/core.xml')) list.push([`rId${n++}`, REL_CORE, 'docProps/core.xml']);
    if (ctx.index.has('docProps/app.xml')) list.push([`rId${n++}`, REL_EXT, 'docProps/app.xml']);
    if (ctx.index.has('docProps/custom.xml')) list.push([`rId${n++}`, REL_CUSTOM, 'docProps/custom.xml']);
    const thumbnail = ctx.index.names().find((part) => /^docProps\/thumbnail\.(emf|wmf|png|jpe?g)$/i.test(part));
    if (thumbnail) list.push([`rId${n++}`, REL_THUMBNAIL, thumbnail]);
    if (canonical) removePart(ctx, canonical);
    addPart(ctx, name, newRelationshipsText(list));
    addFinding(ctx, 'ROOT_RELS_REBUILT', name);
    return;
  }
  const rels = readRelationships(tree);
  const official = rels.filter((rel) => MAIN_RELS.has(rel.type) && !rel.external);
  if (official.some((rel) => resolveTarget('', rel.target).toLowerCase() === kind.main)) return;
  if (official.length > 0) {
    setAttr(official[0].node, 'Target', kind.main);
    for (const extra of official.slice(1)) removeNode(extra.node);
  } else {
    const used = new Set(rels.map((rel) => rel.id));
    const node = createElement('Relationship', [['Id', nextSeamId(used)], ['Type', kind.relType], ['Target', kind.main]]);
    node.parent = root;
    root.children.push(node);
  }
  touch(ctx, canonical);
  addFinding(ctx, 'ROOT_RELS_FIXED', canonical);
}

function flagMissingParts(ctx, from) {
  for (const entry of ctx.findings.slice(from)) {
    if (entry.code !== 'REL_REMOVED') continue;
    const source = sourceOfRels(entry.part);
    const essential = (entry.data.targets || []).filter((target) => !OPTIONAL_TARGET.test(resolveTarget(source === null ? '' : source, target)));
    if (essential.length > 0) addFinding(ctx, 'PARTS_MISSING', entry.part, { n: essential.length });
  }
}

const VISIO_LISTS = [
  { part: 'visio/pages/pages.xml', item: 'Page' },
  { part: 'visio/masters/masters.xml', item: 'Master' }
];

function listedLinks(listTree, relsTree, item) {
  const root = documentElement(listTree);
  const ids = new Set(readRelationships(relsTree).map((rel) => rel.id));
  const out = [];
  if (!root) return out;
  for (const node of elementChildren(root, item)) {
    const link = elementChildren(node, 'Rel')[0];
    const id = link ? getAttrLocal(link, 'id') : null;
    if (id !== null) out.push({ node, id, known: ids.has(id) });
  }
  return out;
}

function sweepVisioLists(ctx) {
  for (const { part, item } of VISIO_LISTS) {
    const listed = ctx.index.canonical(part);
    const rels = listed ? ctx.index.canonical(relsPathFor(listed)) : null;
    if (!listed || !rels) continue;
    const listTree = getTree(ctx, listed);
    const relsTree = getTree(ctx, rels);
    if (!listTree || !relsTree) continue;
    const gone = listedLinks(listTree, relsTree, item).filter((link) => !link.known);
    if (gone.length === 0) continue;
    for (const link of gone) removeNode(link.node);
    touch(ctx, listed);
    addFinding(ctx, 'REF_REMOVED', listed, { n: gone.length, loss: 'visio' });
  }
}

function fail(check, detail) {
  return { ok: false, tier: TIER_FAILED, failed: [{ check, detail }] };
}

export async function verifyZipKind(bytes, env, kind) {
  const read = strictRead(bytes, 0);
  if (!read.intact || read.entries.length === 0) return fail(1, 'zip');
  const names = read.entries.map((entry) => entry.name);
  const index = new PartIndex(names);
  const trees = new Map();
  for (const entry of read.entries) {
    if (!isXmlPath(entry.name) || entry.data.length > (env.xmlPartLimit || XML_PART_LIMIT)) continue;
    const { text } = decodeXml(entry.data);
    if (!(await checkWellFormed(env, text))) return fail(2, entry.name);
    trees.set(entry.name, parseTree(text));
  }
  const typesName = index.canonical('[Content_Types].xml');
  const ct = typesName ? readContentTypes(trees.get(typesName)) : null;
  if (!ct || !ct.root) return fail(4, 'types');
  for (const name of names) {
    if (name === '[Content_Types].xml') continue;
    if (!contentTypeOf(name, ct)) return fail(4, name);
  }
  for (const name of names) {
    if (!isRelsPath(name)) continue;
    const source = sourceOfRels(name);
    for (const rel of readRelationships(trees.get(name))) {
      if (rel.external || rel.target === 'NULL') continue;
      if (source !== null && !index.has(resolveTarget(source, rel.target))) return fail(3, `${name} ${rel.target}`);
    }
  }
  if (kind.family === 'visio') {
    for (const { part, item } of VISIO_LISTS) {
      const listed = index.canonical(part);
      const rels = listed ? index.canonical(relsPathFor(listed)) : null;
      if (!listed || !rels || !trees.has(listed) || !trees.has(rels)) continue;
      const dangling = listedLinks(trees.get(listed), trees.get(rels), item).find((link) => !link.known);
      if (dangling) return fail(3, `${listed} ${dangling.id}`);
    }
  }
  const rootName = index.canonical('_rels/.rels');
  const official = rootName ? readRelationships(trees.get(rootName)).find((rel) => MAIN_RELS.has(rel.type) && !rel.external) : null;
  const main = official ? index.canonical(resolveTarget('', official.target)) : null;
  if (!main || main.toLowerCase() !== kind.main) return fail(5, 'main');
  if (contentTypeOf(main, ct) !== kind.type) return fail(5, 'type');
  if (!index.has(relsPathFor(main))) return fail(5, 'rels');
  return { ok: true, tier: 1, failed: [], main };
}

function outputParts(ctx) {
  const parts = [];
  for (const part of ctx.parts.values()) parts.push({ name: part.name, data: part.isXml && part.changed ? encodeUtf8(part.text) : part.bytes, mtime: part.mtime });
  return parts;
}

function detectedOf(ctx) {
  return { kind: ctx.format.key, chip: ctx.format.key.toUpperCase(), label: detectedLabel(null, ctx.format) };
}

function result(ctx, outcome, extra) {
  return {
    outcome,
    detected: detectedOf(ctx),
    findings: ctx.findings,
    sentence: sentenceFor(outcome, ctx.findings, extra.reason),
    output: null,
    extraOutput: null,
    preview: null,
    verified: false,
    ...extra.fields
  };
}

export async function finishZipKind(ctx, env, bytes, detected, progress) {
  const kind = ZIP_KINDS[detected.key];
  ctx.family = kind.family;
  ctx.main = detected.main;
  ctx.format = { key: detected.key, ext: kind.ext, family: kind.family };
  if (ctx.inputExt !== kind.ext) {
    ctx.extCorrected = true;
    addFinding(ctx, 'EXTENSION_CORRECTED', null, { from: ctx.inputExt, to: kind.ext });
  }
  progress('package', 0.2);
  repairRootRels(ctx, kind);
  const mark = ctx.findings.length;
  repairRels(ctx);
  flagMissingParts(ctx, mark);
  if (kind.family === 'visio') sweepVisioLists(ctx);
  progress('package', 0.6);
  const types = repairTypes(ctx, kind);
  flushTrees(ctx);
  progress('package', 1);

  if (types.unknown.length > 0) {
    return result(ctx, 'failed', { reason: copy.reasons.zipKindTypes });
  }

  if (!ctx.changed && ctx.strictIntact && !ctx.extCorrected && !ctx.forceOutput) {
    progress('verify', 0);
    const original = await verifyZipKind(bytes, env, kind);
    progress('verify', 1);
    if (original.ok) return result(ctx, 'noProblems', { fields: { output: null, verified: false } });
  }

  progress('verify', 0);
  const out = writeZip(outputParts(ctx));
  const verdict = await verifyZipKind(out, env, kind);
  progress('verify', 1);
  if (!verdict.ok) {
    ctx.findings.push(finding('VERIFY_FAILED', null, { check: verdict.failed[0].check }));
    return result(ctx, 'failed', { reason: copy.reasons.zipKindVerify });
  }
  progress('write', 0);
  const outcome = countLoss(ctx.findings) > 0 ? 'partial' : 'repaired';
  progress('write', 1);
  return result(ctx, outcome, {
    fields: {
      output: { bytes: out, name: `${baseName(ctx.name)} (repaired).${kind.ext}`, mime: kind.mime },
      inventory: buildInventory(ctx),
      verified: true,
      tier: tierFor(ctx, true)
    }
  });
}
