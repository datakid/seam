import { parseTree, documentElement, localName, prefixOf, elementChildren, getAttrLocal, decodeEntities, escapeText, escapeAttr } from '../xml-repair.js';
import { encodeUtf8 } from '../xml-clean.js';
import { writeOdf } from './write.js';
import { odfMime } from './identify.js';

const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const MANIFEST = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0';
const REPEAT_CAP = 256;
const CELL_CAP = 200000;

function rootOf(text) {
  try {
    return documentElement(parseTree(text));
  } catch {
    return null;
  }
}

function visit(root, onElement) {
  const stack = [[root.children, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top[1] >= top[0].length) {
      stack.pop();
      continue;
    }
    const child = top[0][top[1]++];
    if (child.type === 'el' && onElement(child)) stack.push([child.children, 0]);
  }
}

const FIELDS = new Set(['page-number', 'page-count', 'page-continuation', 'sheet-name', 'date', 'time', 'file-name', 'title', 'subject', 'creator', 'initial-creator', 'print-date', 'print-time', 'author-name', 'author-initials', 'chapter', 'variable-get', 'user-defined']);
const NON_TEXT = new Set(['note', 'annotation', 'binary-data', 'settings', 'scripts', 'font-face-decls', 'styles', 'automatic-styles']);
const isOfficeMeta = (node) => localName(node.name) === 'meta' && prefixOf(node.name) !== 'text';
const MASTER_PARTS = new Set(['header', 'footer', 'header-left', 'footer-left', 'header-first', 'footer-first']);

function inlineText(node, into, fields) {
  const stack = [[node.children, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top[1] >= top[0].length) {
      stack.pop();
      continue;
    }
    const child = top[0][top[1]++];
    if (child.type === 'text' || child.type === 'cdata') into.push(child.type === 'text' ? decodeEntities(child.raw) : child.raw);
    else if (child.type === 'el') {
      const local = localName(child.name);
      if (local === 's') into.push(' '.repeat(Math.min(REPEAT_CAP, Math.max(1, parseInt(getAttrLocal(child, 'c') || '1', 10) || 1))));
      else if (local === 'tab') into.push('\t');
      else if (local === 'line-break') into.push('\n');
      else if (fields && FIELDS.has(local)) fields.seen = true;
      else if (!NON_TEXT.has(local) && !isOfficeMeta(child)) stack.push([child.children, 0]);
    }
  }
}

export function paragraphsOf(text) {
  const root = typeof text === 'string' ? rootOf(text) : null;
  if (!root) return [];
  const out = [];
  visit(root, (child) => {
    const local = localName(child.name);
    if (local !== 'p' && local !== 'h') return true;
    const parts = [];
    inlineText(child, parts);
    const line = parts.join('');
    if (line.trim()) out.push(line);
    return false;
  });
  return out;
}

export function masterParagraphsOf(text, family) {
  if (family === 'presentation' || family === 'graphics') return [];
  const root = typeof text === 'string' ? rootOf(text) : null;
  if (!root) return [];
  const out = [];
  visit(root, (child) => {
    const local = localName(child.name);
    if (!MASTER_PARTS.has(local)) return true;
    visit(child, (inner) => {
      const kind = localName(inner.name);
      if (kind !== 'p' && kind !== 'h') return true;
      const parts = [];
      const fields = { seen: false };
      inlineText(inner, parts, fields);
      const line = parts.join('').replace(/\s+/g, ' ').trim();
      const words = line.match(/[\p{L}\p{N}]+/gu) || [];
      if (!words.length || (fields.seen && words.length <= 2)) return false;
      out.push(line);
      return false;
    });
    return false;
  });
  return out;
}

function cellText(cell) {
  const lines = [];
  for (const p of elementChildren(cell)) {
    const local = localName(p.name);
    if (local !== 'p' && local !== 'h') continue;
    const parts = [];
    inlineText(p, parts);
    lines.push(parts.join(''));
  }
  if (lines.length) return lines.join('\n');
  const value = getAttrLocal(cell, 'value') ?? getAttrLocal(cell, 'date-value') ?? getAttrLocal(cell, 'time-value') ?? getAttrLocal(cell, 'string-value') ?? getAttrLocal(cell, 'boolean-value');
  return value === null ? '' : value;
}

function repeat(node, attr) {
  const n = parseInt(getAttrLocal(node, attr) || '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function collectRows(node, rows, budget) {
  visit(node, (child) => {
    const local = localName(child.name);
    if (local !== 'table-row') return local === 'table-rows' || local === 'table-header-rows' || local === 'table-row-group';
    const cells = [];
    for (const cell of elementChildren(child)) {
      const kind = localName(cell.name);
      if (kind !== 'table-cell' && kind !== 'covered-table-cell') continue;
      const text = kind === 'covered-table-cell' ? '' : cellText(cell);
      const times = text ? Math.min(REPEAT_CAP, repeat(cell, 'number-columns-repeated')) : repeat(cell, 'number-columns-repeated');
      if (!text && times > REPEAT_CAP) {
        cells.push({ text: '', times: 1 });
        continue;
      }
      cells.push({ text, times });
    }
    while (cells.length && !cells[cells.length - 1].text) cells.pop();
    const row = [];
    for (const cell of cells) for (let i = 0; i < cell.times && budget.n > 0; i++, budget.n--) row.push(cell.text);
    const times = Math.min(REPEAT_CAP, repeat(child, 'number-rows-repeated'));
    for (let i = 0; i < times; i++) rows.push(row);
    return false;
  });
}

export function sheetsOf(text) {
  const root = typeof text === 'string' ? rootOf(text) : null;
  if (!root) return [];
  const sheets = [];
  const budget = { n: CELL_CAP };
  visit(root, (child) => {
    if (localName(child.name) !== 'table') return true;
    const rows = [];
    collectRows(child, rows, budget);
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    const name = getAttrLocal(child, 'name');
    sheets.push({ name: name === null ? `Sheet${sheets.length + 1}` : name, rows });
    return false;
  });
  return sheets.filter((sheet) => sheet.rows.some((row) => row.some((cell) => cell)));
}

function manifestFor(mime) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="${MANIFEST}" manifest:version="1.2">\n <manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/>\n <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>\n</manifest:manifest>\n`;
}

function contentFor(body, extra = '') {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content xmlns:office="${OFFICE}" xmlns:text="${TEXT}"${extra} office:version="1.2"><office:body>${body}</office:body></office:document-content>\n`;
}

function paragraph(text) {
  const lines = text.split('\n');
  return `<text:p>${lines.map((line) => escapeText(line).replace(/\t/g, '<text:tab/>')).join('<text:line-break/>')}</text:p>`;
}

export function buildOdt(paragraphs) {
  const mime = odfMime('text');
  const body = `<office:text>${paragraphs.length ? paragraphs.map(paragraph).join('') : '<text:p/>'}</office:text>`;
  return writeOdf(mime, [{ name: 'content.xml', data: encodeUtf8(contentFor(body)) }, { name: 'META-INF/manifest.xml', data: encodeUtf8(manifestFor(mime)) }]);
}

export function buildOds(sheets) {
  const mime = odfMime('spreadsheet');
  const tables = sheets.map((sheet) => {
    const rows = sheet.rows.map((row) => `<table:table-row>${row.length ? row.map((cell) => (cell ? `<table:table-cell office:value-type="string">${paragraph(cell)}</table:table-cell>` : '<table:table-cell/>')).join('') : '<table:table-cell/>'}</table:table-row>`);
    return `<table:table table:name="${escapeAttr(sheet.name)}">${rows.join('')}</table:table>`;
  });
  const body = `<office:spreadsheet>${tables.join('') || '<table:table table:name="Sheet1"><table:table-row><table:table-cell/></table:table-row></table:table>'}</office:spreadsheet>`;
  return writeOdf(mime, [{ name: 'content.xml', data: encodeUtf8(contentFor(body, ` xmlns:table="${TABLE}"`)) }, { name: 'META-INF/manifest.xml', data: encodeUtf8(manifestFor(mime)) }]);
}

const GARBLED = /[\uFFFD<>]|="|&(lt|gt|amp);/;
const REMNANT = /="|">|\/>|<\/|<[A-Za-z][\w-]*:|\b[A-Za-z][\w-]*:[A-Za-z][\w-]*=|[A-Za-z]:[A-Za-z][\w-]*>|&(?:lt|gt|amp|quot);/;
const LONGEST = 8000;

export function readable(line) {
  let kept = line;
  if (line.includes('\uFFFD') || REMNANT.test(line)) {
    const tokens = line.split(/\s+/).filter(Boolean);
    const marked = tokens.filter((t) => REMNANT.test(t)).length;
    const replaced = line.includes('\uFFFD');
    if (marked >= 3 || (!replaced && marked >= 2 && marked * 10 >= tokens.length)) return [];
    const broken = replaced ? GARBLED : REMNANT;
    kept = tokens.filter((t) => !broken.test(t)).join(' ');
  }
  if (!kept.trim()) return [];
  if (kept.length <= LONGEST) return [kept];
  const out = [];
  let rest = kept;
  while (rest.length > LONGEST) {
    let cut = rest.lastIndexOf(' ', LONGEST);
    if (cut < LONGEST / 2) cut = LONGEST;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^ /, '');
  }
  if (rest) out.push(rest);
  return out;
}

export function salvageOdf(sources, family, masters = []) {
  if (family === 'spreadsheet') {
    const sheets = sources.flatMap(sheetsOf);
    for (const sheet of sheets) sheet.rows = sheet.rows.map((row) => row.map((cell) => (cell.includes('\uFFFD') || REMNANT.test(cell) ? readable(cell).join(' ') : cell)));
    if (sheets.length) {
      const seen = new Map();
      for (const sheet of sheets) {
        const count = seen.get(sheet.name) || 0;
        seen.set(sheet.name, count + 1);
        if (count) sheet.name = `${sheet.name} (${count + 1})`;
      }
      const lines = sheets.flatMap((sheet) => sheet.rows.map((row) => row.join('\t')));
      return { bytes: buildOds(sheets), sub: 'spreadsheet', preview: lines.join('\n').slice(0, 600) };
    }
  }
  const body = sources.flatMap(paragraphsOf).flatMap(readable);
  const paragraphs = body.concat(masters.flatMap((text) => masterParagraphsOf(text, family)).flatMap(readable));
  if (!paragraphs.length) return null;
  return { bytes: buildOdt(paragraphs), sub: 'text', preview: paragraphs.join('\n').slice(0, 600) };
}
