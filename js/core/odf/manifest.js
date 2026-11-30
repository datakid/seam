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

function serialize(version, entries, rootNode) {
  const prefix = rootNode && rootNode.name.includes(':') ? rootNode.name.slice(0, rootNode.name.indexOf(':')) : 'manifest';
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const rootAttrs = rootNode ? rootNode.attrs.slice() : [];
  if (rootNode && !rootAttrs.some(([n]) => n === `xmlns:${prefix}`)) rootAttrs.push([`xmlns:${prefix}`, NS]);
  if (rootNode) lines.push(`<${rootNode.name}${rootAttrs.map(([n, v]) => ` ${n}="${v}"`).join('')}>`);
  else lines.push(`<${prefix}:manifest xmlns:${prefix}="${NS}"${version ? ` ${prefix}:version="${escapeAttr(version)}"` : ''}>`);
  for (const e of entries) {
    if (e.node && !e.rewrite) {
      const attrs = e.node.attrs.map(([n, v]) => ` ${n}="${v}"`).join('');
      lines.push(` <${e.node.name}${attrs}${e.inner ? `>${e.inner}</${e.node.name}>` : '/>'}`);
    } else {
      lines.push(` <${prefix}:file-entry ${prefix}:full-path="${escapeAttr(e.path)}" ${prefix}:media-type="${escapeAttr(e.mediaType || '')}"/>`);
    }
  }
  lines.push(rootNode ? `</${rootNode.name}>` : `</${prefix}:manifest>`);
  return lines.join('\n') + '\n';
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

export function checkManifest(manifest, files, rootMime, subdocs) {
  const findings = [];
  const all = new Set(files);
  all.add('mimetype');
  const present = new Set(files.filter(listedInManifest));
  if (!manifest) {
    const entries = [{ path: '/', mediaType: rootMime }];
    for (const [dir, mime] of subdocs) entries.push({ path: dir, mediaType: mime });
    for (const name of present) entries.push({ path: name, mediaType: mediaTypeFor(name) });
    findings.push(['ODF_MANIFEST_REBUILT', { n: entries.length }, false]);
    return { changed: true, soft: false, text: serialize('1.2', entries, null), findings, entries };
  }
  const kept = [];
  const seen = new Set();
  const lostNames = [];
  let cacheRemoved = 0;
  let silent = 0;
  let duplicates = 0;
  let rootFixed = false;
  for (const e of manifest.entries) {
    const path = e.path;
    if (seen.has(path)) {
      duplicates++;
      continue;
    }
    seen.add(path);
    if (path === '/') {
      if (e.mediaType !== rootMime) {
        rootFixed = true;
        kept.push({ path, mediaType: rootMime, node: e.node, rewrite: true });
        continue;
      }
    } else if (!path.endsWith('/') && !all.has(path)) {
      if (path.startsWith('META-INF/')) silent++;
      else if (CACHE.test(path)) cacheRemoved++;
      else lostNames.push(path);
      continue;
    } else if (path.endsWith('/') && subdocs.has(path) && !e.mediaType) {
      kept.push({ path, mediaType: subdocs.get(path), node: e.node, rewrite: true });
      continue;
    }
    kept.push({ path, mediaType: e.mediaType, node: e.node, inner: e.node.children.length ? innerXml(e.node) : '' });
  }
  if (!seen.has('/')) {
    rootFixed = true;
    kept.unshift({ path: '/', mediaType: rootMime });
  }
  let added = 0;
  for (const [dir, mime] of subdocs) {
    if (seen.has(dir)) continue;
    kept.push({ path: dir, mediaType: mime });
    added++;
  }
  for (const name of present) {
    if (seen.has(name)) continue;
    kept.push({ path: name, mediaType: mediaTypeFor(name) });
    added++;
  }
  if (rootFixed) findings.push(['ODF_MANIFEST_ROOT_FIXED', { mime: rootMime }, false]);
  if (lostNames.length) findings.push(['ODF_LISTED_MISSING', { n: lostNames.length, names: lostNames.slice(0, 5).join(', ') }, false]);
  if (added) findings.push(['ODF_MANIFEST_ENTRY_ADDED', { n: added }, false]);
  if (duplicates) findings.push(['ODF_MANIFEST_DUPLICATE_REMOVED', { n: duplicates }, false]);
  if (cacheRemoved) findings.push(['ODF_MANIFEST_ENTRY_REMOVED', { n: cacheRemoved }, true]);
  if (!findings.length) return { changed: false, soft: silent > 0, text: silent ? serialize(manifest.version, kept, manifest.root) : null, findings, entries: kept };
  const hard = findings.some(([, , soft]) => !soft);
  return { changed: hard, soft: !hard, text: serialize(manifest.version, kept, manifest.root), findings, entries: kept };
}
