import { encodeUtf8, decodeXml } from '../xml-clean.js';
import { repairXml, parseTree, documentElement, localName, prefixOf, elementChildren, getAttrLocal, setAttr, serializeTree } from '../xml-repair.js';
import { baseName } from '../report.js';
import { copy } from '../../copy.js';
import { odfFinding } from './findings.js';
import { processXml, wellFormed, add, result, textOfPart, verifyOdf, notChecked } from './repair.js';
import { salvageOdf, paragraphsOf, sheetsOf } from './salvage.js';
import { ODF_TYPES, FLAT_EXT, odfMime, subtypeOf } from './identify.js';
import { snapNamespaces } from './vocabulary.js';

const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const BODY_FAMILY = { text: 'text', spreadsheet: 'spreadsheet', presentation: 'presentation', drawing: 'graphics' };
const FAMILY_SUB = { text: 'text', spreadsheet: 'spreadsheet', presentation: 'presentation', graphics: 'graphics' };

const flatMime = (sub) => `${odfMime(sub)}-flat-xml`;

function detectedFor(family) {
  const ext = family ? FLAT_EXT[family] : null;
  return { kind: ext || 'odf', chip: ext ? ext.toUpperCase() : 'ODF', label: ext ? `${copy.odf.formats[ext]} (.${ext})` : copy.odf.formats.unknown };
}

function parse(text) {
  try {
    const tree = parseTree(text);
    const root = documentElement(tree);
    return root ? { tree, root } : null;
  } catch {
    return null;
  }
}

function shape(root) {
  const bound = new Map();
  for (const [name, value] of root.attrs) {
    if (name === 'xmlns') bound.set('', value);
    else if (name.startsWith('xmlns:')) bound.set(name.slice(6), value);
  }
  const body = bound.get(prefixOf(root.name)) === OFFICE && localName(root.name) === 'document' ? elementChildren(root, 'body')[0] || null : null;
  const kind = body ? elementChildren(body).map((c) => localName(c.name)).find((k) => BODY_FAMILY[k]) : null;
  return { body, family: kind ? BODY_FAMILY[kind] : null };
}

function declaredFamily(root) {
  const sub = subtypeOf(getAttrLocal(root, 'mimetype'));
  return sub ? ODF_TYPES[sub].family : null;
}

function mimetypeAttr(root) {
  for (const pair of root.attrs) if (pair[0].endsWith(':mimetype') || pair[0] === 'mimetype') return pair[0];
  return `${prefixOf(root.name) || 'office'}:mimetype`;
}

function findLocal(root, local) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child.type !== 'el') continue;
      if (localName(child.name) === local) return child;
      stack.push(child);
    }
  }
  return null;
}

function familyFromBody(root) {
  for (const [kind, family] of Object.entries(BODY_FAMILY)) if (findLocal(root, kind)) return family;
  return null;
}

const wrap = (node) => (node ? serializeTree({ children: [node] }) : null);

const NON_BODY = new Set(['settings', 'scripts', 'font-face-decls', 'styles', 'automatic-styles', 'master-styles']);
const isNonBody = (node) => node.type === 'el' && (NON_BODY.has(localName(node.name)) || (localName(node.name) === 'meta' && prefixOf(node.name) !== 'text'));

function dropNonBody(root) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    node.children = node.children.filter((child) => !isNonBody(child));
    for (const child of node.children) if (child.type === 'el') stack.push(child);
  }
}
const BODY_START = /<(?:[\w.-]+:)?body[\s>]/;

const ORPHAN_START = /<(text:(?:p|h|list)|table:table|draw:page)[\s>/]/;
const ORPHAN_FAMILY = { 'draw:page': 'presentation', 'table:table': 'spreadsheet' };

const SECTION_ENDS = ['</office:meta>', '</office:settings>', '</office:scripts>', '</office:font-face-decls>', '</office:styles>', '</office:automatic-styles>', '</office:master-styles>'];

const MASTERS_OPEN = '<office:master-styles';
const MASTERS_CLOSE = '</office:master-styles>';

function mastersBefore(raw, limit) {
  const start = raw.indexOf(MASTERS_OPEN);
  if (start === -1 || start >= limit) return null;
  const close = raw.indexOf(MASTERS_CLOSE, start);
  const end = close === -1 || close >= limit ? limit : close + MASTERS_CLOSE.length;
  const parsed = parse(repairXml(`<office:document>${raw.slice(start, end)}`).text);
  return parsed ? wrap(findLocal(parsed.root, 'master-styles')) : null;
}

function orphan(raw) {
  const from = SECTION_ENDS.reduce((at, end) => Math.max(at, raw.lastIndexOf(end) === -1 ? -1 : raw.lastIndexOf(end) + end.length), 0);
  const found = ORPHAN_START.exec(raw.slice(from));
  if (!found) return { content: null, masters: null, family: null };
  found.index += from;
  const family = ORPHAN_FAMILY[found[1]] || 'text';
  const wrapped = parse(repairXml(`<office:body><office:${family}>${raw.slice(found.index)}`).text);
  return wrapped ? { content: serializeTree(wrapped.tree), masters: null, family, at: found.index } : { content: null, masters: null, family: null };
}

function pieces(raw) {
  const fixed = parse(repairXml(raw).text);
  const body = fixed ? findLocal(fixed.root, 'body') : null;
  if (body) return { content: wrap(body), masters: wrap(findLocal(fixed.root, 'master-styles')), family: familyFromBody(body) };
  const at = raw.search(BODY_START);
  const tail = at > 0 ? parse(repairXml(raw.slice(at)).text) : null;
  if (tail) return { content: serializeTree(tail.tree), masters: mastersBefore(raw, at), family: familyFromBody(tail.root) };
  const lone = orphan(raw);
  if (lone.content) return { ...lone, masters: mastersBefore(raw, lone.at) };
  if (!fixed) return lone;
  const masters = wrap(findLocal(fixed.root, 'master-styles'));
  dropNonBody(fixed.root);
  return { content: serializeTree(fixed.tree), masters, family: null };
}

const COVERAGE = 0.8;

function wordSet(lines) {
  return new Set((lines.join(' ').match(/[\p{L}\p{N}]+/gu) || []).map((w) => w.toLowerCase()));
}

function sheetsHoldText(content) {
  const cells = wordSet(sheetsOf(content).flatMap((sheet) => sheet.rows.flat()));
  const all = wordSet(paragraphsOf(content));
  return all.size === 0 || cells.size >= COVERAGE * all.size;
}

async function salvage(ctx, env, detected, family, reason, failure) {
  const findings = ctx.findings.filter((f) => f.severity === 'loss' || f.code.startsWith('MULTI_'));
  if (failure) findings.push(odfFinding('VERIFY_FAILED', null, { check: failure.check }));
  const held = Array.from(ctx.parts.values())[0];
  const raw = ctx.lost.size ? Array.from(ctx.lost.values())[0] : held ? decodeXml(held.data).text : '';
  const found = pieces(raw);
  const wanted = found.family || family || null;
  const asText = wanted === 'spreadsheet' && found.content && !sheetsHoldText(found.content);
  const salvaged = found.content ? salvageOdf([found.content], asText ? 'text' : wanted, found.masters ? [found.masters] : []) : null;
  if (salvaged) {
    const verdict = await verifyOdf(salvaged.bytes, env);
    if (verdict.ok) {
      findings.push(odfFinding('SALVAGE_TEXT_ONLY'));
      const ext = ODF_TYPES[salvaged.sub].ext;
      return result('salvaged', detected, findings, {
        output: { bytes: salvaged.bytes, name: `${baseName(ctx.name)} (salvaged text).${ext}`, mime: odfMime(salvaged.sub) },
        preview: salvaged.preview
      });
    }
  }
  return result('failed', detected, findings, { reason });
}

const ROOT_TAG = /<([\w.-]+):document\s([^>]*)>/;
const BODY_FAMILY_START = /<(?:[\w.-]+:)?body[\s>]\s*<(?:[\w.-]+:)?(text|spreadsheet|presentation|drawing)[\s>]/;

function lightShape(text) {
  const root = ROOT_TAG.exec(text.length > 32768 ? text.slice(0, 32768) : text);
  if (!root) return null;
  const bound = new RegExp(`xmlns:${root[1].replace(/[.]/g, '\\.')}\\s*=\\s*"${OFFICE.replace(/[.]/g, '\\.')}"`);
  if (!bound.test(root[2])) return null;
  const body = BODY_FAMILY_START.exec(text);
  if (!body) return null;
  const named = /\smimetype\s*=\s*"([^"]*)"/.exec(root[2].replace(/\s[\w.-]+:mimetype/g, ' mimetype'));
  const sub = named ? subtypeOf(named[1]) : null;
  return { family: BODY_FAMILY[body[1]], declared: sub ? ODF_TYPES[sub].family : null };
}

function structureDamaged(ctx) {
  return ctx.findings.some((f) => f.code === 'XML_REPAIRED' || (f.code === 'XML_CHARS_REMOVED' && f.data.removed > 0));
}

export async function repairFlatOdf(identity, bytes, input, env) {
  const ctx = { name: input.name, findings: [], parts: new Map(), lost: new Map(), changed: false };
  if (identity.unsupported) return result('notSupported', { kind: 'odf', chip: 'ODF', label: copy.odf.formats.unknown }, [], { sentence: copy.odf.detection.unsupported });
  const cut = identity.prefix > 0 ? identity.prefix : 0;
  if (cut) {
    ctx.changed = true;
    add(ctx, 'ODF_FLAT_PREFIX_REMOVED', null, { n: cut });
  }
  const part = { name: input.name, data: cut ? bytes.subarray(cut) : bytes, text: null, state: 'ok', holeBytes: 0, mtime: null, method: 8, odf: true };
  ctx.parts.set(part.name, part);
  await processXml(ctx, part, env);

  const lostFamily = identity.subtype ? ODF_TYPES[identity.subtype].family : null;
  if (ctx.findings.some((f) => f.code === 'XML_TOO_LARGE_UNCHECKED')) {
    if (!cut) return result('failed', detectedFor(lostFamily), ctx.findings, { reason: notChecked(part.data.length, env) });
    const ext = identity.ext || 'fodt';
    return result('repaired', detectedFor(lostFamily), ctx.findings, { output: { bytes: part.data, name: `${baseName(ctx.name)} (repaired).${ext}`, mime: flatMime(identity.subtype || 'text') } });
  }
  if (ctx.lost.size) {
    return salvage(ctx, env, detectedFor(lostFamily), lostFamily, copy.odf.reasons.flatUnreadable);
  }

  let text = textOfPart(part);
  const snapped = snapNamespaces(text);
  if (snapped.n > 0) {
    text = snapped.text;
    ctx.changed = true;
    add(ctx, 'ODF_NAMESPACE_FIXED', null, { n: snapped.n });
  }
  const quick = ctx.changed ? null : lightShape(text);
  if (quick && quick.declared === quick.family) return result('noProblems', detectedFor(quick.family), ctx.findings);
  const read = parse(text);
  const found = read ? shape(read.root) : { body: null, family: null };
  const family = found.family || (read ? declaredFamily(read.root) : null) || lostFamily;
  const detected = detectedFor(family);
  if (!read || !found.body || !found.family) {
    add(ctx, 'ODF_FLAT_NO_BODY', null, {});
    return salvage(ctx, env, detected, family, copy.odf.reasons.flatUnreadable);
  }

  const declared = declaredFamily(read.root);
  let out = text;
  if (declared !== found.family) {
    const why = getAttrLocal(read.root, 'mimetype') === null ? 'missing' : declared ? 'wrong' : 'unreadable';
    setAttr(read.root, mimetypeAttr(read.root), odfMime(FAMILY_SUB[found.family]));
    out = serializeTree(read.tree);
    ctx.changed = true;
    add(ctx, 'ODF_FLAT_TYPE_FIXED', null, { why, label: copy.odf.formats[FLAT_EXT[found.family]] });
  }

  if (!ctx.changed) return result('noProblems', detected, ctx.findings);
  if (!(await wellFormed(env, out))) return salvage(ctx, env, detected, family, copy.reasons.verify, { check: 2 });
  const ext = FLAT_EXT[found.family];
  if (structureDamaged(ctx)) add(ctx, 'ODF_FLAT_NO_CHECKSUM', null, {});
  const outcome = ctx.findings.some((f) => f.severity === 'loss') ? 'partial' : 'repaired';
  return result(outcome, detected, ctx.findings, { output: { bytes: encodeUtf8(out), name: `${baseName(ctx.name)} (repaired).${ext}`, mime: flatMime(FAMILY_SUB[found.family]) } });
}
