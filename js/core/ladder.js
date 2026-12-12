import { salvage } from './salvage.js';
import { verifyPackage } from './verify.js';
import { TIER_STRUCTURAL } from './tiers.js';
import { writeZip } from './zip-write.js';
import { partDamaged } from './opc-fit.js';
import { rowOfPath } from './registry.js';
import { OUTPUT_MIME } from './constants.js';
import { PartIndex, getTree, setText, removePart, repairRels, repairContentTypes, readRelationships, relsPathFor, isRelsPath, flushTrees, outputParts } from './package.js';
import { sweepReferences } from './ref-sweep.js';
import { loadSchemaTable, packageFits } from './schema-check.js';
import { openedTable } from './schema-fill.js';
import { loadSchemaValues } from './schema-values.js';
import { problemCount } from './schema-prune.js';
import { masterXml, layoutXml, themeXml } from './legacy/pptx.js';

const SOURCE_LIMIT = 32 * 1024 * 1024;
const PACKAGE_LIMIT = 96 * 1024 * 1024;
const FIRST_ID = 2147483648;
const FREE_FORM = /^customXml\//i;

export const OFFER_ROLES = Object.freeze({ output: 'mostComplete', extraOutput: 'mostLikelyToOpen' });
export const OFFER_STRICT = Object.freeze({ output: 'mostComplete', extraOutput: 'mostLikelyToOpen', extra: 'strict' });

const DROPPED = new Set([
  'coreProperties', 'extendedProperties', 'customProperties',
  'wordSettings', 'wordFontTable', 'wordWebSettings',
  'pptPresProps', 'pptViewProps',
  'chartStyle', 'chartColorStyle', 'themeOverride'
]);
const RENEWED = new Set(['theme', 'pptSlideLayout', 'pptSlideMaster']);
const CROSS_PART = new Set(['XLSX_STYLE_CLEARED']);

export async function cleanCandidate(sources, family, name, env) {
  let total = 0;
  for (const text of sources.values()) {
    total += typeof text === 'string' ? text.length : 0;
    if (total > SOURCE_LIMIT) return null;
  }
  const built = salvage(sources, family, name);
  if (!built.ok) return null;
  const verdict = await verifyPackage(built.bytes, env, { key: built.key, ext: built.key });
  if (!verdict.ok) return null;
  return { output: { bytes: built.bytes, name: built.name, mime: built.mime }, tier: TIER_STRUCTURAL, length: built.length };
}

function copyOf(pkg) {
  const parts = new Map();
  for (const [name, part] of pkg.parts) parts.set(name, { ...part });
  return {
    ...pkg,
    parts,
    index: new PartIndex(pkg.index.names()),
    trees: new Map(),
    dirty: new Set(),
    findings: pkg.findings.slice(),
    removedRels: new Map(),
    silentParts: new Set(pkg.silentParts),
    lost: new Map(),
    changed: true
  };
}

function damagedSidePart(pkg, name) {
  if (name === '[Content_Types].xml' || isRelsPath(name) || !partDamaged(pkg, name)) return null;
  const row = rowOfPath(name);
  return row && (DROPPED.has(row.kind) || RENEWED.has(row.kind)) ? row : null;
}

function highestId(pkg, skip) {
  let highest = FIRST_ID;
  for (const part of pkg.parts.values()) {
    if (part.name === skip || typeof part.text !== 'string') continue;
    const row = rowOfPath(part.name);
    if (!row || !['pptSlideMaster', 'pptPresentation', 'pptNotesMaster', 'pptHandoutMaster'].includes(row.kind)) continue;
    for (const match of part.text.matchAll(/<(?:[\w.-]+:)?(?:sldMasterId|sldLayoutId|notesMasterId|handoutMasterId)\b[^>]*?\sid\s*=\s*["'](\d+)["']/g)) {
      const value = Number(match[1]);
      if (value > highest && value < 4294967295) highest = value;
    }
  }
  return highest;
}

function masterText(pkg, name) {
  const relsName = pkg.index.canonical(relsPathFor(name));
  const tree = relsName ? getTree(pkg, relsName) : null;
  const layouts = tree ? readRelationships(tree).filter((rel) => !rel.external && rel.id && /\/slideLayout$/.test(rel.type || '')) : [];
  let next = highestId(pkg, name);
  const list = layouts.map((rel) => `<p:sldLayoutId id="${++next}" r:id="${rel.id}"/>`).join('');
  return masterXml().replace(/<p:sldLayoutIdLst>.*?<\/p:sldLayoutIdLst>/, list === '' ? '' : `<p:sldLayoutIdLst>${list}</p:sldLayoutIdLst>`);
}

function treat(pkg, name, row) {
  if (DROPPED.has(row.kind)) {
    removePart(pkg, name);
    return true;
  }
  if (row.kind === 'pptSlideLayout') setText(pkg, name, layoutXml());
  else if (row.kind === 'pptSlideMaster') setText(pkg, name, masterText(pkg, name));
  else if (row.kind === 'theme') setText(pkg, name, themeXml());
  else return false;
  return true;
}

function leftDamaged(pkg, treated) {
  for (const part of pkg.parts.values()) {
    const name = part.name;
    if (!part.isXml || treated.has(name) || name === '[Content_Types].xml' || isRelsPath(name)) continue;
    if (partDamaged(pkg, name)) return true;
  }
  return false;
}

async function keptProblems(pkg, env) {
  const table = await loadSchemaTable(env);
  const values = await loadSchemaValues(env);
  if (!table || !table.elements) return 1;
  const opened = openedTable(table);
  for (const part of pkg.parts.values()) {
    if (!part.isXml || !/\.xml$/i.test(part.name) || FREE_FORM.test(part.name)) continue;
    const tree = getTree(pkg, part.name);
    if (tree && problemCount(opened, values, tree) > 0) return 1;
  }
  return 0;
}

function textOf(pkg) {
  const sources = new Map();
  for (const part of pkg.parts.values()) if (part.isXml && typeof part.text === 'string') sources.set(part.name, part.text);
  return sources;
}

export async function strictCandidate(source, base, env, plain) {
  const floor = plain ? plain.length : 0;
  try {
    if (!source || !source.format || !source.parts) return null;
    let size = 0;
    let candidates = 0;
    for (const part of source.parts.values()) {
      size += part.bytes ? part.bytes.length : 0;
      if (damagedSidePart(source, part.name)) candidates++;
    }
    if (candidates === 0 || size > PACKAGE_LIMIT || source.findings.some((f) => CROSS_PART.has(f.code))) return null;
    const pkg = copyOf(source);
    const treated = new Set();
    for (const name of [...pkg.parts.keys()]) {
      const row = damagedSidePart(pkg, name);
      if (row && treat(pkg, name, row)) treated.add(name);
    }
    if (treated.size === 0) return null;
    repairRels(pkg);
    repairContentTypes(pkg, pkg.silentParts);
    sweepReferences(pkg);
    flushTrees(pkg);
    if (leftDamaged(pkg, treated)) return null;
    if (!packageFits(pkg, await loadSchemaTable(env))) return null;
    if (plain && (await keptProblems(pkg, env)) > 0) return null;
    const built = salvage(textOf(pkg), pkg.family, base);
    const length = built.ok ? built.length : 0;
    if (length < floor) return null;
    const bytes = writeZip(outputParts(pkg));
    const verdict = await verifyPackage(bytes, env, pkg.format);
    if (!verdict.ok) return null;
    return { output: { bytes, name: `${base} (simplified).${pkg.format.ext}`, mime: OUTPUT_MIME[pkg.format.key] }, tier: TIER_STRUCTURAL, treated: [...treated] };
  } catch {
    return null;
  }
}

export async function offerSecond(ctx, sources, env, extraOutput) {
  if (extraOutput) return { extraOutput, offers: OFFER_ROLES };
  const plain = await cleanCandidate(sources, ctx.family, ctx.baseName, env);
  const strict = await strictCandidate(ctx.source, ctx.baseName, env, plain);
  if (strict) return { extraOutput: strict.output, offers: OFFER_STRICT };
  if (!plain) return { extraOutput: null, offers: null };
  return { extraOutput: plain.output, offers: OFFER_ROLES };
}
