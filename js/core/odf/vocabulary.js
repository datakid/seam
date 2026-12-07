import { parseTree, documentElement, localName, prefixOf } from '../xml-repair.js';

const BASE = 'urn:oasis:names:tc:opendocument:xmlns:';
const OFFICE = `${BASE}office:1.0`;

const URIS = [
  'animation:1.0',
  'chart:1.0',
  'config:1.0',
  'database:1.0',
  'datastyle:1.0',
  'dr3d:1.0',
  'drawing:1.0',
  'form:1.0',
  'manifest:1.0',
  'meta:1.0',
  'of:1.2',
  'office:1.0',
  'presentation:1.0',
  'script:1.0',
  'smil-compatible:1.0',
  'style:1.0',
  'svg-compatible:1.0',
  'table:1.0',
  'text:1.0',
  'xsl-fo-compatible:1.0'
].map((tail) => BASE + tail);

const KNOWN = new Set(URIS);

const CHILDREN = {
  'document-content': ['scripts', 'font-face-decls', 'automatic-styles', 'body'],
  'document-styles': ['font-face-decls', 'styles', 'automatic-styles', 'master-styles'],
  'document-meta': ['meta'],
  'document-settings': ['settings'],
  document: ['meta', 'settings', 'scripts', 'font-face-decls', 'styles', 'automatic-styles', 'master-styles', 'body']
};

const OFFICE_ELEMENTS = new Set([
  'annotation', 'annotation-end', 'automatic-styles', 'binary-data', 'body', 'change-info', 'chart', 'database', 'dde-source', 'document',
  'document-content', 'document-meta', 'document-settings', 'document-styles', 'drawing', 'event-listeners', 'font-face-decls', 'forms',
  'image', 'master-styles', 'meta', 'presentation', 'script', 'scripts', 'settings', 'spreadsheet', 'styles', 'text'
]);

const MAX_DISTANCE = 2;

function distance(a, b) {
  if (Math.abs(a.length - b.length) > MAX_DISTANCE) return MAX_DISTANCE + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length];
}

function nearest(uri) {
  let best = null;
  let bestDistance = MAX_DISTANCE + 1;
  let tied = false;
  for (const known of URIS) {
    const d = distance(uri, known);
    if (d < bestDistance) {
      best = known;
      bestDistance = d;
      tied = false;
    } else if (d === bestDistance) tied = true;
  }
  return best !== null && !tied ? best : null;
}

function rootTag(text) {
  const start = text.search(/<[^?!/\s]/);
  if (start === -1) return null;
  const end = text.indexOf('>', start);
  return end === -1 ? null : [start, end];
}

export function snapNamespaces(text) {
  const span = rootTag(text);
  if (!span) return { text, n: 0 };
  let n = 0;
  const head = text.slice(span[0], span[1]).replace(/(\sxmlns(?::[\w.-]+)?=")([^"]{8,160})"/g, (all, lead, uri) => {
    if (KNOWN.has(uri)) return all;
    const snapped = nearest(uri);
    if (snapped === null) return all;
    n++;
    return `${lead}${snapped}"`;
  });
  return n === 0 ? { text, n } : { text: text.slice(0, span[0]) + head + text.slice(span[1]), n };
}

export function vocabularyIssue(text) {
  let root;
  try {
    root = documentElement(parseTree(text));
  } catch {
    return 'unreadable';
  }
  if (!root) return 'root';
  const bound = new Map();
  for (const [name, value] of root.attrs) {
    if (name === 'xmlns') bound.set('', value);
    else if (name.startsWith('xmlns:')) bound.set(name.slice(6), value);
  }
  const inOffice = (name) => bound.get(prefixOf(name)) === OFFICE;
  const allowed = CHILDREN[localName(root.name)];
  if (!inOffice(root.name) || !allowed) return 'root';
  const stack = [root];
  while (stack.length) {
    for (const child of stack.pop().children) {
      if (child.type !== 'el') continue;
      if (inOffice(child.name) && !OFFICE_ELEMENTS.has(localName(child.name))) return 'name';
      stack.push(child);
    }
  }
  return null;
}
