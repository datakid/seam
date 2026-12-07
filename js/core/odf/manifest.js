import { parseTree, documentElement, localName, getAttrLocal, elementChildren, escapeAttr } from '../xml-repair.js';

const NS = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0';

const TYPES = {
  xml: 'text/xml',
  rdf: 'application/rdf+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  svm: 'image/x-svm',
  wmf: 'image/x-wmf',
  emf: 'image/x-emf',
  webp: 'image/webp',
  pdf: 'application/pdf',
  bin: 'application/vnd.sun.star.oleobject'
};

export function listedInManifest(name) {
  return name !== 'mimetype' && !name.startsWith('META-INF/');
}

export function mediaTypeFor(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  if (name.startsWith('ObjectReplacements/')) return 'application/x-openoffice-gdimetafile;windows_formatname="GDIMetaFile"';
  return TYPES[ext] || 'application/octet-stream';
}

export function readManifest(text) {
  if (typeof text !== 'string') return null;
  let root;
  try {
    root = documentElement(parseTree(text));
  } catch {
    return null;
  }
  if (!root || localName(root.name) !== 'manifest') return null;
  const entries = [];
  for (const node of elementChildren(root, 'file-entry')) {
    const path = getAttrLocal(node, 'full-path');
    if (path === null) continue;
    entries.push({
      path,
      mediaType: getAttrLocal(node, 'media-type'),
      encrypted: elementChildren(node, 'encryption-data').length > 0,
      node
    });
  }
  return { root, version: getAttrLocal(root, 'version'), entries };
}

function prefixOf(name) {
  return name.includes(':') ? name.slice(0, name.indexOf(':') + 1) : '';
}

function withValues(node, values) {
  const attrs = node.attrs.slice();
  const like = attrs.find(([n]) => localName(n) === 'full-path');
  const prefix = like ? prefixOf(like[0]) : prefixOf(node.name);
  for (const [local, value] of Object.entries(values || {})) {
    if (value === null || value === undefined) continue;
    const i = attrs.findIndex(([n]) => localName(n) === local && !n.startsWith('xmlns'));
    if (i === -1) attrs.push([`${prefix}${local}`, escapeAttr(value)]);
    else attrs[i] = [attrs[i][0], escapeAttr(value)];
  }
  return attrs;
}

function serialize(version, entries, rootNode, rootValues) {
  const prefix = rootNode && rootNode.name.includes(':') ? rootNode.name.slice(0, rootNode.name.indexOf(':')) : 'manifest';
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const rootAttrs = rootNode ? withValues(rootNode, rootValues) : [];
  if (rootNode && !rootAttrs.some(([n]) => n === `xmlns:${prefix}`)) rootAttrs.push([`xmlns:${prefix}`, NS]);
  if (rootNode) lines.push(`<${rootNode.name}${rootAttrs.map(([n, v]) => ` ${n}="${v}"`).join('')}>`);
  else lines.push(`<${prefix}:manifest xmlns:${prefix}="${NS}"${version ? ` ${prefix}:version="${escapeAttr(version)}"` : ''}>`);
  for (const e of entries) {
    if (e.node) {
      const attrs = withValues(e.node, e.set).map(([n, v]) => ` ${n}="${v}"`).join('');
      lines.push(` <${e.node.name}${attrs}${e.inner ? `>${e.inner}</${e.node.name}>` : '/>'}`);
    } else {
      const own = e.version ? ` ${prefix}:version="${escapeAttr(e.version)}"` : '';
      lines.push(` <${prefix}:file-entry ${prefix}:full-path="${escapeAttr(e.path)}" ${prefix}:media-type="${escapeAttr(e.mediaType || '')}"${own}/>`);
    }
  }
  lines.push(rootNode ? `</${rootNode.name}>` : `</${prefix}:manifest>`);
  return lines.join('\n') + '\n';
}

export function strictVersion(version) {
  return typeof version === 'string' && version >= '1.2' ? version : null;
}

function innerXml(node) {
  const out = [];
  const walk = (n) => {
    if (n.type === 'el') {
      out.push('<', n.name);
      for (const [name, value] of n.attrs) out.push(' ', name, '="', value, '"');
      if (!n.children.length) out.push('/>');
      else {
        out.push('>');
        n.children.forEach(walk);
        out.push('</', n.name, '>');
      }
    } else if (n.type === 'text') out.push(n.raw);
  };
  node.children.forEach(walk);
  return out.join('');
}

const CACHE = /^(Thumbnails\/|layout-cache$|Configurations2\/)/;

export function checkManifest(manifest, files, rootMime, subdocs, versions = new Map()) {
  const findings = [];
  const all = new Set(files);
  all.add('mimetype');
  const present = new Set(files.filter(listedInManifest));
  const docVersion = strictVersion(versions.get('/'));
  if (!manifest) {
    const entries = [{ path: '/', mediaType: rootMime, version: docVersion }];
    for (const [dir, mime] of subdocs) entries.push({ path: dir, mediaType: mime, version: strictVersion(versions.get(dir)) });
    for (const name of present) entries.push({ path: name, mediaType: mediaTypeFor(name) });
    findings.push(['ODF_MANIFEST_REBUILT', { n: entries.length }, false]);
    return { changed: true, soft: false, text: serialize(docVersion, entries, null), findings, entries };
  }
  const kept = [];
  const seen = new Set();
  const lostNames = [];
  let cacheRemoved = 0;
  let silent = 0;
  let duplicates = 0;
  let rootFixed = false;
  let versionFrom = null;
  let rootValues = null;
  const slash = manifest.entries.find((e) => e.path === '/');
  const stated = (slash && getAttrLocal(slash.node, 'version')) || manifest.version || null;
  if (docVersion && stated && stated !== docVersion) {
    versionFrom = stated;
    if (manifest.version && manifest.version !== docVersion) rootValues = { version: docVersion };
  }
  for (const e of manifest.entries) {
    const path = e.path;
    if (seen.has(path)) {
      duplicates++;
      continue;
    }
    seen.add(path);
    const inner = e.node.children.length ? innerXml(e.node) : '';
    if (path === '/') {
      const set = {};
      if (e.mediaType !== rootMime) {
        rootFixed = true;
        set['media-type'] = rootMime;
      }
      if (versionFrom) set.version = docVersion;
      kept.push({ path, mediaType: rootMime, node: e.node, inner, set });
      continue;
    } else if (!path.endsWith('/') && !all.has(path)) {
      if (path.startsWith('META-INF/')) silent++;
      else if (CACHE.test(path)) cacheRemoved++;
      else lostNames.push(path);
      continue;
    } else if (path.endsWith('/') && subdocs.has(path) && !e.mediaType) {
      kept.push({ path, mediaType: subdocs.get(path), node: e.node, inner, set: { 'media-type': subdocs.get(path) } });
      continue;
    }
    kept.push({ path, mediaType: e.mediaType, node: e.node, inner });
  }
  if (!seen.has('/')) {
    rootFixed = true;
    kept.unshift({ path: '/', mediaType: rootMime, version: docVersion });
  }
  let added = 0;
  for (const [dir, mime] of subdocs) {
    if (seen.has(dir)) continue;
    kept.push({ path: dir, mediaType: mime, version: strictVersion(versions.get(dir)) });
    added++;
  }
  for (const name of present) {
    if (seen.has(name)) continue;
    kept.push({ path: name, mediaType: mediaTypeFor(name) });
    added++;
  }
  if (rootFixed) findings.push(['ODF_MANIFEST_ROOT_FIXED', { mime: rootMime }, false]);
  if (versionFrom) findings.push(['ODF_MANIFEST_VERSION_FIXED', { from: versionFrom, to: docVersion }, false]);
  if (lostNames.length) findings.push(['ODF_LISTED_MISSING', { n: lostNames.length, names: lostNames.slice(0, 5).join(', ') }, false]);
  if (added) findings.push(['ODF_MANIFEST_ENTRY_ADDED', { n: added }, false]);
  if (duplicates) findings.push(['ODF_MANIFEST_DUPLICATE_REMOVED', { n: duplicates }, false]);
  if (cacheRemoved) findings.push(['ODF_MANIFEST_ENTRY_REMOVED', { n: cacheRemoved }, true]);
  if (!findings.length) return { changed: false, soft: silent > 0, text: silent ? serialize(manifest.version, kept, manifest.root, rootValues) : null, findings, entries: kept };
  const hard = findings.some(([, , soft]) => !soft);
  return { changed: hard, soft: !hard, text: serialize(manifest.version, kept, manifest.root, rootValues), findings, entries: kept };
}
