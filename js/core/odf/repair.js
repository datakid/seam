import { strictRead } from '../zip-read.js';
import { recoverEntries, mergeEntries, mergeCopies } from '../zip-recover.js';
import { decodeXml, cleanChars, encodeUtf8 } from '../xml-clean.js';
import { resolveHoles, spliceHoles } from '../xml-holes.js';
import { repairXml, parseTree, documentElement, localName, elementChildren, getAttrLocal, serializeTree } from '../xml-repair.js';
import { repairNamespaces, repairDeclaration } from '../ns-repair.js';
import { checkWellFormed } from '../verify.js';
import { countLoss, sentenceFor, baseName } from '../report.js';
import { TIER_STRUCTURAL } from '../tiers.js';
import { XML_PART_LIMIT } from '../constants.js';
import { copy } from '../../copy.js';
import { odfFinding } from './findings.js';
import { readManifest, checkManifest, listedInManifest } from './manifest.js';
import { writeOdf } from './write.js';
import { salvageOdf } from './salvage.js';
import { auditZip } from './zip-audit.js';
import { snapNamespaces, vocabularyIssue } from './vocabulary.js';
import { ODF_TYPES, odfMime, subtypeOf, subtypeForExt, odfIdentity } from './identify.js';

const STRUCTURAL = new Set(['NO_EOCD', 'BAD_CD', 'BAD_CD_ENTRY', 'BAD_LOCAL', 'NAME_MISMATCH', 'BAD_NAME', 'SHORT_DATA']);
const BODY_FAMILY = { text: 'text', spreadsheet: 'spreadsheet', presentation: 'presentation', drawing: 'graphics' };
const SUB_BODY = { text: 'text', spreadsheet: 'spreadsheet', presentation: 'presentation', drawing: 'graphics', chart: 'chart', math: 'formula', image: 'image' };
const SIGNATURES = new Set(['META-INF/documentsignatures.xml', 'META-INF/macrosignatures.xml', 'META-INF/packagesignatures.xml']);
const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;
const XML_NAME = /\.(xml|rdf)$/i;
const CHECK = { zip: 1, mimetype: 1, xml: 2, manifest: 3, content: 4 };

const CUT_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256];
const NEAR_STEPS = [0, 1, 2, 3, 4, 6, 8, 12, 16, 32, 64, 128, 256];
const SLACK = 4096;
const CUT_BUDGET = 32 * 1024 * 1024;
const DENSE_RUN = 6;
const DENSE_SPAN = 4096;

const DOCTYPE = /^(\uFEFF?\s*(?:<\?xml[^?]*\?>)?\s*(?:<!--[\s\S]*?-->\s*)*)<!DOCTYPE\s+[A-Za-z_:][\w:.-]*(?:\s+(?:PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*')|SYSTEM\s+(?:"[^"]*"|'[^']*')))?\s*>/;

function withoutDoctype(text) {
  const m = DOCTYPE.exec(text);
  return m ? m[1] + text.slice(m[0].length) : text;
}

export function wellFormed(env, text) {
  return checkWellFormed(env, withoutDoctype(text));
}

function isXmlName(name) {
  return XML_NAME.test(name);
}

export function add(ctx, code, part = null, data = {}) {
  ctx.findings.push(odfFinding(code, part, data));
}

function inputExt(name) {
  const dot = String(name || '').lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function readCopy(bytes, prefix) {
  const strict = strictRead(bytes, prefix);
  let entries = strict.entries;
  const dropped = strict.dropped.slice();
  let endsEarly = false;
  if (!strict.intact) {
    const recovered = recoverEntries(bytes, strict.entries);
    entries = mergeEntries(strict.entries, recovered.entries);
    for (const name of recovered.dropped) dropped.push(name);
    endsEarly = recovered.endsEarly;
  }
  return { strict, entries, dropped, endsEarly };
}

function readExtras(copies) {
  return copies.map((extra) => {
    const bytes = new Uint8Array(extra.buffer);
    const identity = odfIdentity(bytes);
    return identity ? readCopy(bytes, identity.prefix || 0) : null;
  });
}

function loadEntries(ctx, bytes, identity, copies) {
  const prefix = identity.prefix || 0;
  const first = readCopy(bytes, prefix);
  const strict = first.strict;
  let entries = first.entries;
  let endsEarly = first.endsEarly;
  const dropped = first.dropped;
  const directoryBroken = !strict.eocdFound || strict.errors.some((e) => STRUCTURAL.has(e)) || strict.parsed !== strict.total;
  const extras = readExtras(copies);
  let merged = null;
  if (extras.length) {
    merged = mergeCopies([first.entries, ...extras.map((read) => (read === null ? [] : read.entries))]);
    entries = merged.entries;
    if (extras.some((read, i) => read !== null && merged.used[i + 1] && !read.endsEarly)) endsEarly = false;
  }
  const autoShift = (strict.shift === undefined ? 0 : strict.shift) - prefix;
  ctx.strictIntact = strict.intact && prefix === 0 && autoShift === 0 && !identity.damagedStart;
  ctx.firstName = strict.intact && strict.entries.length ? strict.entries[0].name : null;
  if (autoShift > 0 && !identity.prefixGarbage) add(ctx, 'ZIP_PREFIX_DATA', null, { bytes: autoShift });
  if (identity.prefixGarbage) add(ctx, 'ZIP_PREFIX_DATA', null, { bytes: identity.prefixGarbage });
  if ((!strict.intact && directoryBroken) || autoShift < 0) add(ctx, 'ZIP_DIRECTORY_REBUILT', null, { n: entries.length });
  if (endsEarly) add(ctx, 'ZIP_ENDS_EARLY');
  for (const raw of new Set(dropped)) add(ctx, 'ZIP_PATH_DROPPED', raw);
  if (dropped.length) ctx.changed = true;
  for (const entry of entries) {
    if (entry.state === 'unreadable') {
      ctx.changed = true;
      add(ctx, 'ZIP_ENTRY_UNREADABLE', entry.name);
      continue;
    }
    if (entry.state === 'unsupported') {
      ctx.changed = true;
      add(ctx, 'ZIP_UNSUPPORTED_METHOD', entry.name, { method: entry.method });
      continue;
    }
    if (ctx.parts.has(entry.name)) continue;
    let data = entry.data;
    let holeBytes = 0;
    if (entry.holes && isXmlName(entry.name)) {
      const spliced = spliceHoles(entry.whole, entry.holes);
      if (spliced !== null) {
        data = spliced.bytes;
        holeBytes = spliced.lost;
      }
    }
    if (entry.rejected > 0) add(ctx, 'ZIP_ENTRY_CHOSEN', entry.name, { n: entry.rejected + 1 });
    if (entry.copy > 0) {
      ctx.changed = true;
      add(ctx, 'MULTI_PART_FROM', entry.name, { from: copies[entry.copy - 1].name, n: entry.copy + 1 });
    }
    if (entry.state === 'partial') {
      ctx.changed = true;
      const kept = holeBytes > 0 ? entry.whole.length - holeBytes : entry.data.length;
      const pct = entry.expectedSize > 0 ? Math.min(99, Math.floor((kept / entry.expectedSize) * 100)) : null;
      add(ctx, 'ZIP_ENTRY_TRUNCATED', entry.name, { pct, bytes: kept });
    } else if (entry.state === 'crcMismatch') {
      ctx.changed = true;
      add(ctx, 'ZIP_ENTRY_CRC', entry.name);
    }
    ctx.parts.set(entry.name, { name: entry.name, data, holeBytes, state: entry.state, mtime: entry.mtime, method: entry.method, text: null, changed: false });
  }
  if (merged) {
    const contributed = new Set(entries.map((entry) => entry.copy));
    copies.forEach((extra, i) => {
      if (contributed.has(i + 1)) return;
      const why = extras[i] === null ? 'unreadable' : merged.used[i + 1] ? 'unused' : 'different';
      add(ctx, 'MULTI_COPY_UNUSED', null, { name: extra.name, why });
    });
  }
}

function denseStart(events) {
  for (let at = 0; at + DENSE_RUN < events.length; at++) if (events[at + DENSE_RUN] - events[at] <= DENSE_SPAN) return events[at];
  return events.length ? events[0] : undefined;
}

function damageStart(text, events) {
  if (!events) return undefined;
  const bad = text.indexOf('�');
  return bad >= 0 ? events.find((at) => at >= bad - SLACK) : denseStart(events);
}

async function cutFrom(env, text, from, steps, fallback, budget) {
  let at = from;
  let tags = -1;
  for (const step of steps) {
    while (tags < step && at > 0) {
      at = text.lastIndexOf('<', at - 1 + (tags < 0 ? 1 : 0));
      tags++;
      if (at <= 0) return fallback;
    }
    if (budget.left < at) return fallback;
    budget.left -= at;
    const candidate = repairXml(text.slice(0, at));
    if (candidate.hasRoot && (await checkWellFormed(env, candidate.text))) return { ...candidate, truncated: true, truncatedAt: candidate.truncatedAt ?? at };
  }
  return fallback;
}

async function cutBack(env, text, fallback) {
  const budget = { left: Math.max(CUT_BUDGET, text.length) };
  const first = damageStart(text, fallback.events);
  if (first !== undefined) {
    const near = await cutFrom(env, text, first, NEAR_STEPS, null, budget);
    if (near) return near;
  }
  return cutFrom(env, text, text.length, CUT_STEPS, fallback, budget);
}

const MARKUP_TAG = /<(?![!?])(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
const BROKEN_ATTRIBUTE = /\s[^\s=<>"'\/]*\uFFFD[^\s=<>"'\/]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?/g;

function cleanNames(text) {
  if (!text.includes('\uFFFD')) return text;
  return text.replace(MARKUP_TAG, (tag) => {
    if (!tag.includes('\uFFFD')) return tag;
    const split = /^<\/?[^\s\/>]*/.exec(tag)[0].length;
    return tag.slice(0, split).replace(/\uFFFD/g, '') + tag.slice(split).replace(BROKEN_ATTRIBUTE, '');
  });
}

export function notChecked(length, env) {
  return copy.reasons.mainTooLarge(Math.max(1, Math.round(length / 1048576)), Math.round((env.xmlPartLimit || XML_PART_LIMIT) / 1048576));
}

export async function processXml(ctx, part, env) {
  if (part.data.length === 0) return;
  if (part.data.length > (env.xmlPartLimit || XML_PART_LIMIT)) {
    add(ctx, 'XML_TOO_LARGE_UNCHECKED', part.name, { mb: Math.max(1, Math.round(part.data.length / 1048576)) });
    return;
  }
  const decoded = decodeXml(part.data);
  const holed = part.holeBytes > 0 ? resolveHoles(decoded.text) : { text: decoded.text, holes: 0 };
  const cleaned = cleanChars(holed.text);
  if (decoded.invalid > 0) cleaned.text = cleanNames(cleaned.text);
  const named = repairNamespaces(cleaned.text);
  const declared = repairDeclaration(named.text);
  let text = declared.text;
  let changed = cleaned.changed || decoded.invalid > 0 || holed.holes > 0 || named.count > 0 || declared.count > 0;
  const found = [];
  if (named.count > 0) found.push(['XML_NAMESPACE_FIXED', { n: named.count }]);
  if (declared.count > 0) found.push(['XML_DECLARATION_FIXED', {}]);
  if (decoded.invalid > 0) found.push(['XML_INVALID_BYTES', { n: decoded.invalid }]);
  if (holed.holes > 0) found.push(['XML_HOLE_DROPPED', { n: holed.holes, bytes: part.holeBytes }]);
  if (cleaned.changed) found.push(['XML_CHARS_REMOVED', { n: cleaned.removed + cleaned.escaped, removed: cleaned.removed }]);
  if (!(await wellFormed(env, text))) {
    let repaired = repairXml(text);
    const renamed = repairNamespaces(repaired.text);
    if (renamed.count > 0) {
      repaired = { ...repaired, text: renamed.text };
      found.push(['XML_NAMESPACE_FIXED', { n: renamed.count }]);
    }
    if ((!repaired.hasRoot || !(await checkWellFormed(env, repaired.text))) && (part.state === 'partial' || part.state === 'crcMismatch')) repaired = await cutBack(env, text, repaired);
    if (!repaired.hasRoot || !(await checkWellFormed(env, repaired.text))) return lose(ctx, part, text, found);
    text = repaired.text;
    changed = true;
    const s = repaired.stats;
    const counted = s.autoClosed + s.strayClosed + s.dupAttrs + s.quotedAttrs + s.droppedAttrs + s.escaped + s.trailingContent + (repaired.truncated ? 0 : s.dropped);
    if (counted > 0) found.push(['XML_REPAIRED', { ...s, dropped: repaired.truncated ? 0 : s.dropped }]);
    if (repaired.truncated) found.push(['XML_TRUNCATED_CLOSED', { at: repaired.truncatedAt }]);
  }
  if ((part.odf || ODF_XML_PART.test(part.name)) && (part.state !== 'ok' || changed)) {
    const snapped = snapNamespaces(text);
    if (snapped.n > 0) {
      text = snapped.text;
      changed = true;
      found.push(['ODF_NAMESPACE_FIXED', { n: snapped.n }]);
    }
    if (!/(^|\/)manifest\.xml$/.test(part.name) && vocabularyIssue(text) !== null) return lose(ctx, part, text, found);
  }
  part.text = text;
  part.changed = changed;
  if (changed) ctx.changed = true;
  for (const [code, data] of found) add(ctx, code, part.name, data);
}

function lose(ctx, part, text, found) {
  ctx.lost.set(part.name, text);
  ctx.parts.delete(part.name);
  ctx.changed = true;
  add(ctx, 'XML_UNRECOVERABLE', part.name);
  for (const [code, data] of found) add(ctx, code, part.name, data);
}

export function textOfPart(part) {
  return part.text !== null ? part.text : decodeXml(part.data).text;
}

function treeOf(ctx, name) {
  const part = ctx.parts.get(name);
  if (!part) return null;
  if (part.tree === undefined) {
    try {
      part.tree = part.data.length === 0 && part.text === null ? null : documentElement(parseTree(textOfPart(part)));
    } catch {
      part.tree = null;
    }
  }
  return part.tree;
}

function bodyKind(ctx, dir = '') {
  const root = treeOf(ctx, `${dir}content.xml`);
  const body = root ? elementChildren(root, 'body')[0] : null;
  if (!body) return null;
  for (const child of elementChildren(body)) {
    const local = localName(child.name);
    if (SUB_BODY[local]) return local;
  }
  return null;
}

function mimetypeText(ctx, dir = '') {
  const part = ctx.parts.get(`${dir}mimetype`);
  return part ? new TextDecoder('utf-8', { fatal: false }).decode(part.data) : null;
}

function chooseType(ctx, identity, manifest, input) {
  const family = BODY_FAMILY[bodyKind(ctx)] || null;
  const rootEntry = manifest ? manifest.entries.find((e) => e.path === '/') : null;
  const candidates = [subtypeOf(mimetypeText(ctx)), rootEntry ? subtypeOf(rootEntry.mediaType) : null, identity.subtype, subtypeForExt(inputExt(input.name))];
  for (const sub of candidates) if (sub && (!family || ODF_TYPES[sub].family === family)) return { sub, guessed: false };
  if (family) return { sub: family, guessed: true };
  for (const sub of candidates) if (sub) return { sub, guessed: false };
  return { sub: null, guessed: true };
}

function subdocuments(ctx) {
  const out = new Map();
  for (const name of ctx.parts.keys()) {
    const m = /^(.+\/)content\.xml$/.exec(name);
    if (!m || m[1].startsWith('META-INF/')) continue;
    const dir = m[1];
    const own = mimetypeText(ctx, dir);
    if (own && own.startsWith('application/vnd.oasis.opendocument.')) {
      out.set(dir, own.trim());
      continue;
    }
    const kind = bodyKind(ctx, dir);
    out.set(dir, kind ? odfMime(SUB_BODY[kind]) : null);
  }
  return out;
}

const ODF_XML_PART = /(^|\/)(content|styles|meta|settings|manifest)\.xml$/;

const VERSION_PARTS = ['content.xml', 'styles.xml', 'meta.xml', 'settings.xml'];

function odfVersion(ctx, dir = '') {
  for (const name of VERSION_PARTS) {
    const root = treeOf(ctx, `${dir}${name}`);
    const version = root ? getAttrLocal(root, 'version') : null;
    if (version) return version;
  }
  return null;
}

function versionsOf(ctx, subdocs) {
  const out = new Map([['/', odfVersion(ctx)]]);
  for (const dir of subdocs.keys()) out.set(dir, odfVersion(ctx, dir));
  return out;
}

function decodeUri(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveRef(base, href) {
  const segments = base.split('/').filter(Boolean);
  for (const piece of decodeUri(href).split('/')) {
    if (piece === '' || piece === '.') continue;
    if (piece === '..') {
      if (!segments.length) return null;
      segments.pop();
    } else segments.push(piece);
  }
  return segments.join('/');
}

const FRAME_CONTENT = new Set(['text-box', 'image', 'object', 'object-ole', 'applet', 'floating-frame', 'plugin', 'table']);

function packageIndex(ctx) {
  const names = new Set(ctx.parts.keys());
  const dirs = new Set(['']);
  for (const name of names) {
    const segments = name.split('/');
    for (let i = 1; i < segments.length; i++) dirs.add(segments.slice(0, i).join('/'));
  }
  return { names, dirs };
}

function isDangling(node, base, index) {
  const href = localName(node.name) === 'a' ? null : getAttrLocal(node, 'href');
  if (!href || href.startsWith('#') || EXTERNAL.test(href) || href.startsWith('/')) return false;
  const target = resolveRef(base, href.split('#')[0]);
  return target !== null && !index.names.has(target) && !index.dirs.has(target);
}

function walk(root, visitor) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    for (const child of node.children) {
      if (child.type !== 'el') continue;
      visitor(child, node);
      stack.push(child);
    }
  }
}

function danglingRefs(ctx) {
  const index = packageIndex(ctx);
  const out = [];
  for (const name of index.names) {
    if (!/(^|\/)(content|styles)\.xml$/.test(name)) continue;
    const root = treeOf(ctx, name);
    if (!root) continue;
    const base = name.slice(0, name.lastIndexOf('/') + 1);
    let n = 0;
    walk(root, (child) => {
      if (isDangling(child, base, index)) n++;
    });
    if (n) out.push([name, n]);
  }
  return out;
}

function dropDanglingImages(ctx) {
  const index = packageIndex(ctx);
  const out = [];
  for (const name of index.names) {
    if (!/(^|\/)(content|styles)\.xml$/.test(name)) continue;
    const root = treeOf(ctx, name);
    if (!root) continue;
    const base = name.slice(0, name.lastIndexOf('/') + 1);
    const hits = [];
    walk(root, (child, parent) => {
      if (localName(child.name) === 'image' && localName(parent.name) === 'frame' && isDangling(child, base, index) && !elementChildren(child, 'binary-data').length) hits.push([child, parent]);
    });
    if (!hits.length) continue;
    const frames = new Set();
    for (const [image, frame] of hits) {
      frame.children = frame.children.filter((child) => child !== image);
      frames.add(frame);
    }
    for (const frame of frames) {
      if (frame.children.some((child) => child.type === 'el' && FRAME_CONTENT.has(localName(child.name))) || !frame.parent) continue;
      frame.parent.children = frame.parent.children.filter((child) => child !== frame);
    }
    const part = ctx.parts.get(name);
    part.text = serializeTree(root.parent);
    part.changed = true;
    part.tree = undefined;
    ctx.changed = true;
    out.push([name, hits.length]);
  }
  return out;
}

function detectedFor(sub) {
  const ext = sub ? ODF_TYPES[sub].ext : null;
  return { kind: ext || 'odf', chip: ext ? ext.toUpperCase() : 'ODF', label: ext ? `${copy.odf.formats[ext]} (.${ext})` : copy.odf.formats.unknown };
}

export function result(outcome, detected, findings, extra = {}) {
  const out = {
    outcome,
    detected,
    findings,
    sentence: extra.sentence || sentenceFor(outcome, findings, extra.reason),
    output: extra.output || null,
    extraOutput: null,
    preview: extra.preview || null,
    verified: Boolean(extra.output)
  };
  if (extra.output) out.tier = TIER_STRUCTURAL;
  return out;
}

export async function verifyOdf(bytes, env) {
  const read = strictRead(bytes, 0);
  if (!read.intact || !read.entries.length) return { ok: false, check: CHECK.zip, detail: 'zip' };
  const first = read.entries[0];
  if (first.name !== 'mimetype' || first.method !== 0) return { ok: false, check: CHECK.mimetype, detail: 'mimetype' };
  const mime = new TextDecoder().decode(first.data);
  if (!subtypeOf(mime)) return { ok: false, check: CHECK.mimetype, detail: 'mimetype' };
  const byName = new Map(read.entries.map((e) => [e.name, e]));
  const texts = new Map();
  for (const entry of read.entries) {
    if (!isXmlName(entry.name) || entry.data.length === 0 || entry.data.length > (env.xmlPartLimit || XML_PART_LIMIT)) continue;
    const { text } = decodeXml(entry.data);
    if (!(await wellFormed(env, text))) return { ok: false, check: CHECK.xml, detail: entry.name };
    texts.set(entry.name, text);
  }
  const manifest = texts.has('META-INF/manifest.xml') ? readManifest(texts.get('META-INF/manifest.xml')) : null;
  if (!manifest) return { ok: false, check: CHECK.manifest, detail: 'META-INF/manifest.xml' };
  const listed = new Set(manifest.entries.map((e) => e.path));
  const root = manifest.entries.find((e) => e.path === '/');
  if (!root || root.mediaType !== mime) return { ok: false, check: CHECK.manifest, detail: '/' };
  for (const e of read.entries) if (listedInManifest(e.name) && !e.name.endsWith('/') && !listed.has(e.name)) return { ok: false, check: CHECK.manifest, detail: e.name };
  for (const path of listed) if (path !== '/' && !path.endsWith('/') && !byName.has(path)) return { ok: false, check: CHECK.manifest, detail: path };
  let tree = null;
  try {
    tree = texts.has('content.xml') ? documentElement(parseTree(texts.get('content.xml'))) : null;
  } catch {
    tree = null;
  }
  if (!tree || localName(tree.name) !== 'document-content' || !elementChildren(tree, 'body').length) return { ok: false, check: CHECK.content, detail: 'content.xml' };
  return { ok: true, mime };
}

async function salvageOutcome(ctx, env, detected, family, reason, failure) {
  const findings = ctx.findings.filter((f) => f.severity === 'loss' || f.code.startsWith('MULTI_') || f.code.startsWith('DONOR_'));
  if (failure) findings.push(odfFinding('VERIFY_FAILED', null, { check: failure.check }));
  const sources = [];
  const masters = [];
  for (const name of ['content.xml', 'styles.xml']) {
    const part = ctx.parts.get(name);
    const into = name === 'content.xml' ? sources : masters;
    if (part) into.push(textOfPart(part));
    else if (ctx.lost.has(name)) into.push(repairXml(ctx.lost.get(name)).text);
  }
  const salvaged = salvageOdf(sources, family, masters);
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

function borrowFromDonor(ctx, donor, family) {
  const bytes = new Uint8Array(donor.buffer);
  const identity = odfIdentity(bytes);
  if (!identity) return add(ctx, 'DONOR_UNUSED', null, { name: donor.name, why: 'unreadable' });
  const read = readCopy(bytes, identity.prefix || 0);
  const parts = new Map(read.entries.filter((e) => e.state === 'ok').map((e) => [e.name, e]));
  const content = parts.get('content.xml');
  let donorFamily = identity.subtype ? ODF_TYPES[identity.subtype].family : null;
  if (content) {
    try {
      const root = documentElement(parseTree(decodeXml(content.data).text));
      const body = root ? elementChildren(root, 'body')[0] : null;
      const kind = body ? elementChildren(body).map((c) => localName(c.name)).find((k) => BODY_FAMILY[k]) : null;
      if (kind) donorFamily = BODY_FAMILY[kind];
    } catch {
      donorFamily = donorFamily || null;
    }
  }
  if (!donorFamily && !parts.size) return add(ctx, 'DONOR_UNUSED', null, { name: donor.name, why: 'unreadable' });
  if (donorFamily !== family) return add(ctx, 'DONOR_UNUSED', null, { name: donor.name, why: 'kind' });
  let borrowed = 0;
  for (const name of ['styles.xml']) {
    if (ctx.parts.has(name) || !parts.has(name)) continue;
    const entry = parts.get(name);
    ctx.parts.set(name, { name, data: entry.data, holeBytes: 0, state: 'ok', mtime: entry.mtime, method: entry.method, text: null, changed: false, borrowed: true });
    ctx.lost.delete(name);
    ctx.changed = true;
    borrowed++;
    add(ctx, 'DONOR_PART_BORROWED', name, { from: donor.name });
  }
  if (!borrowed) add(ctx, 'DONOR_UNUSED', null, { name: donor.name, why: 'nothing' });
}

export async function repairOdf(identity, bytes, input, env, transfer = null) {
  const ctx = { name: input.name, findings: [], parts: new Map(), lost: new Map(), changed: false, strictIntact: false, firstName: null };
  if (identity.unsupported) return result('notSupported', { kind: 'odf', chip: 'ODF', label: copy.odf.formats.unknown }, [], { sentence: copy.odf.detection.unsupported });
  if (transfer) {
    ctx.changed = true;
    add(ctx, 'TRANSFER_CRLF_REVERSED', null, { n: transfer.pairs, restored: transfer.restored || 0 });
  }
  loadEntries(ctx, bytes, identity, input.copies || []);
  const irregular = ctx.strictIntact ? auditZip(bytes, identity.prefix || 0) : [];
  if (irregular.length) {
    ctx.changed = true;
    add(ctx, 'ODF_ZIP_IRREGULAR', null, { issues: irregular });
  }

  const manifestPart = ctx.parts.get('META-INF/manifest.xml');
  const early = manifestPart ? readManifest(repairXml(decodeXml(manifestPart.data).text).text) : null;
  if (early && early.entries.some((e) => e.encrypted)) {
    const type = chooseType(ctx, identity, early, input);
    return result('notSupported', detectedFor(type.sub), [], { sentence: copy.odf.detection.encrypted });
  }

  for (const part of Array.from(ctx.parts.values())) if (isXmlName(part.name)) await processXml(ctx, part, env);

  const type = chooseType(ctx, identity, early, input);
  const detected = detectedFor(type.sub);
  if (!type.sub) {
    add(ctx, 'ODF_NO_CONTENT', 'content.xml');
    return salvageOutcome(ctx, env, detected, null, copy.odf.reasons.noContent);
  }
  const family = ODF_TYPES[type.sub].family;
  const mime = odfMime(type.sub);
  if (type.guessed) add(ctx, 'ODF_TYPE_FROM_CONTENT', null, { label: copy.odf.formats[ODF_TYPES[type.sub].ext] });

  const contentRoot = ctx.parts.has('content.xml') ? treeOf(ctx, 'content.xml') : null;
  if (!ctx.parts.has('content.xml') || (ctx.changed && (!contentRoot || !elementChildren(contentRoot, 'body').length))) {
    if (input.donor) add(ctx, 'DONOR_UNUSED', null, { name: input.donor.name, why: 'nothing' });
    add(ctx, 'ODF_NO_CONTENT', 'content.xml');
    return salvageOutcome(ctx, env, detected, family, copy.odf.reasons.noContent);
  }
  if (input.donor) borrowFromDonor(ctx, input.donor, family);

  const mimePart = ctx.parts.get('mimetype');
  const mimeText = mimetypeText(ctx);
  let hard = null;
  let soft = null;
  if (!mimePart) soft = 'missing';
  else if (mimeText !== mime) hard = subtypeOf(mimeText) && subtypeOf(mimeText) !== type.sub ? 'wrong' : 'unreadable';
  else if (mimePart.method !== 0) soft = 'compressed';
  else if (ctx.firstName !== null ? ctx.firstName !== 'mimetype' : !identity.mime) soft = 'position';
  if (hard) {
    ctx.changed = true;
    add(ctx, 'ODF_MIMETYPE_FIXED', 'mimetype', { why: hard });
  }

  const manifestNow = ctx.parts.get('META-INF/manifest.xml');
  const manifest = manifestNow ? readManifest(textOfPart(manifestNow)) : null;
  const fileNames = () => Array.from(ctx.parts.keys()).filter((name) => !name.endsWith('/'));
  const subdocs = subdocuments(ctx);
  let checked = checkManifest(manifest, fileNames(), mime, subdocs, versionsOf(ctx, subdocs));
  for (const [code, data, soft] of checked.findings) if (!soft) add(ctx, code, 'META-INF/manifest.xml', data);
  const rebuilt = new Set(['META-INF/manifest.xml', 'mimetype']);
  const fresh = checked.findings.some(([code]) => code === 'ODF_MANIFEST_REBUILT');
  ctx.findings = ctx.findings.filter((f) => f.code.startsWith('ODF_') || !rebuilt.has(f.part) || (f.severity !== 'loss' && !(fresh && f.part === 'META-INF/manifest.xml')));
  if (checked.changed) ctx.changed = true;

  if (!ctx.changed && ctx.strictIntact) {
    const content = ctx.parts.get('content.xml');
    if (content && ctx.findings.some((f) => f.code === 'XML_TOO_LARGE_UNCHECKED' && f.part === 'content.xml')) return result('failed', detected, ctx.findings, { reason: notChecked(content.data.length, env) });
    return result('noProblems', detected, ctx.findings);
  }
  if (soft) add(ctx, 'ODF_MIMETYPE_FIXED', 'mimetype', { why: soft });
  const signatures = Array.from(ctx.parts.keys()).filter((name) => SIGNATURES.has(name));
  const untouched = checked.text === null && !hard && !irregular.some((issue) => issue === 'duplicate' || issue === 'archives' || issue === 'overlap') && ctx.lost.size === 0 && Array.from(ctx.parts.values()).every((part) => !part.changed && part.state === 'ok') && ctx.findings.every((f) => f.severity !== 'loss' && !f.code.startsWith('XML_') && !f.code.startsWith('MULTI_') && !f.code.startsWith('DONOR_'));
  if (signatures.length && !untouched) {
    for (const name of signatures) ctx.parts.delete(name);
    add(ctx, 'ODF_SIGNATURE_REMOVED');
    const remaining = subdocuments(ctx);
    checked = checkManifest(manifest, fileNames(), mime, remaining, versionsOf(ctx, remaining));
  }
  for (const [code, data, quiet] of checked.findings) if (quiet) add(ctx, code, 'META-INF/manifest.xml', data);
  if (checked.text !== null) {
    const part = ctx.parts.get('META-INF/manifest.xml');
    if (part) {
      part.text = checked.text;
      part.changed = true;
    } else ctx.parts.set('META-INF/manifest.xml', { name: 'META-INF/manifest.xml', data: encodeUtf8(checked.text), text: checked.text, changed: true, mtime: null, method: 8 });
  }

  const stylesListed = manifest ? manifest.entries.some((entry) => entry.path === 'styles.xml') : false;
  if (!ctx.parts.has('styles.xml') && ctx.parts.has('content.xml') && !ctx.findings.some((f) => f.part === 'styles.xml') && (stylesListed || ctx.findings.some((f) => f.code === 'ZIP_DIRECTORY_REBUILT'))) add(ctx, 'ODF_STYLES_MISSING', 'styles.xml');
  for (const [name, n] of dropDanglingImages(ctx)) add(ctx, 'ODF_IMAGE_DROPPED', name, { n });
  for (const [name, n] of danglingRefs(ctx)) add(ctx, 'REF_DANGLING', name, { n });

  const parts = [];
  for (const part of ctx.parts.values()) {
    if (part.name === 'mimetype' || part.name.endsWith('/')) continue;
    parts.push({ name: part.name, data: part.changed && part.text !== null ? encodeUtf8(part.text) : part.data, mtime: part.mtime });
  }
  const out = writeOdf(mime, parts);
  const verdict = await verifyOdf(out, env);
  if (!verdict.ok) return salvageOutcome(ctx, env, detected, family, copy.reasons.verify, verdict);
  const outcome = countLoss(ctx.findings) > 0 ? 'partial' : 'repaired';
  return result(outcome, detected, ctx.findings, { output: { bytes: out, name: `${baseName(ctx.name)} (repaired).${ODF_TYPES[type.sub].ext}`, mime } });
}
