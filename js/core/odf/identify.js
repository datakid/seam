const MIME_PREFIX = 'application/vnd.oasis.opendocument.';
const SCAN_LIMIT = 64 * 1024 * 1024;

export const ODF_TYPES = {
  text: { ext: 'odt', family: 'text' },
  'text-template': { ext: 'ott', family: 'text' },
  'text-master': { ext: 'odm', family: 'text' },
  spreadsheet: { ext: 'ods', family: 'spreadsheet' },
  'spreadsheet-template': { ext: 'ots', family: 'spreadsheet' },
  presentation: { ext: 'odp', family: 'presentation' },
  'presentation-template': { ext: 'otp', family: 'presentation' },
  graphics: { ext: 'odg', family: 'graphics' },
  'graphics-template': { ext: 'otg', family: 'graphics' }
};

const BY_EXT = Object.fromEntries(Object.entries(ODF_TYPES).map(([sub, t]) => [t.ext, sub]));

export function odfMime(sub) {
  return MIME_PREFIX + sub;
}

export function subtypeOf(mime) {
  if (typeof mime !== 'string' || !mime.startsWith(MIME_PREFIX)) return null;
  const sub = mime.slice(MIME_PREFIX.length).trim();
  return ODF_TYPES[sub] ? sub : null;
}

export function subtypeForExt(ext) {
  return BY_EXT[String(ext || '').toLowerCase()] || null;
}

function ascii(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function find(bytes, pattern, from = 0, to = bytes.length) {
  const last = Math.min(to, bytes.length) - pattern.length;
  let i = bytes.indexOf(pattern[0], from);
  while (i !== -1 && i <= last) {
    let k = 1;
    while (k < pattern.length && bytes[i + k] === pattern[k]) k++;
    if (k === pattern.length) return i;
    i = bytes.indexOf(pattern[0], i + 1);
  }
  return -1;
}

const LOCAL = [0x50, 0x4b, 0x03, 0x04];
const MIMETYPE = ascii('mimetype');
const PREFIX = ascii(MIME_PREFIX);
const MANIFEST = ascii('META-INF/manifest.xml');
const CONTENT = ascii('content.xml');
const OOXML = ascii('[Content_Types].xml');

function readMime(bytes, at) {
  let end = at;
  while (end < bytes.length && end - at < 80 && bytes[end] >= 0x21 && bytes[end] < 0x7f) {
    if (bytes[end] === 0x50 && bytes[end + 1] === 0x4b && bytes[end + 2] < 0x10) break;
    end++;
  }
  let out = '';
  for (let i = at; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function headerMime(bytes, local) {
  if (bytes.length < local + 30) return null;
  const nameLength = bytes[local + 26] | (bytes[local + 27] << 8);
  const extraLength = bytes[local + 28] | (bytes[local + 29] << 8);
  if (nameLength !== 8) return null;
  for (let i = 0; i < 8; i++) if (bytes[local + 30 + i] !== MIMETYPE[i]) return null;
  const method = bytes[local + 8] | (bytes[local + 9] << 8);
  const data = local + 30 + 8 + extraLength;
  if (method !== 0) return { local, method, extraLength, mime: null };
  const size = u32(bytes, local + 18);
  if (size > 0 && size <= 80 && data + size <= bytes.length) {
    let mime = '';
    for (let i = data; i < data + size; i++) mime += String.fromCharCode(bytes[i]);
    return { local, method, extraLength, mime };
  }
  return { local, method, extraLength, mime: readMime(bytes, data) };
}

function u16(bytes, at) {
  return bytes[at] | (bytes[at + 1] << 8);
}

function u32(bytes, at) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

function centralNames(bytes) {
  const n = bytes.length;
  let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 65557); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return null;
  const total = u16(bytes, eocd + 10);
  const size = u32(bytes, eocd + 12);
  let at = u32(bytes, eocd + 16);
  const central = (p) => p >= 0 && p + 46 <= n && bytes[p] === 0x50 && bytes[p + 1] === 0x4b && bytes[p + 2] === 0x01 && bytes[p + 3] === 0x02;
  if (!central(at)) {
    if (!central(eocd - size)) return null;
    at = eocd - size;
  }
  const names = [];
  for (let k = 0; k < total; k++) {
    if (!central(at)) return names.length ? names : null;
    const nameLength = u16(bytes, at + 28);
    const skip = 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (at + 46 + nameLength > n) break;
    let name = '';
    for (let i = at + 46; i < at + 46 + nameLength; i++) name += String.fromCharCode(bytes[i]);
    names.push(name);
    at += skip;
  }
  return names;
}

const OTHER_TYPES = new Set(['chart', 'chart-template', 'formula', 'formula-template', 'image', 'image-template', 'base', 'database', 'text-web']);

const FOREIGN = [[0x25, 0x50, 0x44, 0x46], [0x7b, 0x5c, 0x72, 0x74, 0x66], [0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38], [0xd0, 0xcf, 0x11, 0xe0]];

function foreignStart(bytes) {
  return FOREIGN.some((sig) => sig.every((b, i) => bytes[i] === b));
}

function identityFor(mime, local, extra) {
  const sub = subtypeOf(mime);
  const unsupported = !sub && typeof mime === 'string' && OTHER_TYPES.has(mime.slice(MIME_PREFIX.length).trim()) ? true : undefined;
  return {
    kind: 'ODF',
    prefix: local === -1 ? 0 : local,
    prefixGarbage: local > 0 ? local : 0,
    ...extra,
    ...(unsupported ? { unsupported } : {}),
    mime: sub || unsupported ? mime : null,
    subtype: sub,
    ext: sub ? ODF_TYPES[sub].ext : null
  };
}

export function odfIdentity(bytes) {
  if (!bytes || bytes.length < 30) return null;
  if (foreignStart(bytes)) return null;
  const local = find(bytes, LOCAL, 0, Math.min(bytes.length, 1024 * 1024));
  const first = local === -1 ? null : headerMime(bytes, local);
  if (first && first.mime && first.mime.startsWith(MIME_PREFIX)) return identityFor(first.mime, local, {});
  const names = centralNames(bytes);
  if (local === -1 && !names) return null;
  if (names) {
    if (names.includes('[Content_Types].xml')) return null;
    const odf = names.includes('mimetype') || (names.includes('content.xml') && names.includes('META-INF/manifest.xml'));
    if (!odf) return null;
  }
  const limit = Math.min(bytes.length, SCAN_LIMIT);
  if (!names && find(bytes, OOXML, 0, limit) !== -1) return null;
  const mimeAt = find(bytes, PREFIX, 0, Math.min(bytes.length, 1024 * 1024));
  const named = names ? true : find(bytes, MANIFEST, 0, limit) !== -1 && find(bytes, CONTENT, 0, limit) !== -1;
  if (mimeAt === -1 && !named) return null;
  const mime = mimeAt === -1 ? null : readMime(bytes, mimeAt);
  return identityFor(mime, local, local !== 0 ? { damagedStart: true } : {});
}

export const FLAT_EXT = { text: 'fodt', spreadsheet: 'fods', presentation: 'fodp', graphics: 'fodg' };

const FLAT_WINDOW = 16384;
const FLAT_MIME = /office:mimetype\s*=\s*["'](application\/vnd\.oasis\.opendocument\.[a-z-]+)["']/;
const FLAT_ROOT = /<(?:[\w.-]+:)?document\s[^>]*xmlns(?::[\w.-]+)?\s*=\s*["']urn:oasis:names:tc:opendocument:xmlns:office:1\.0["']/;

const FLAT_PARTS = /<\/?(?:office:(?:body|text|spreadsheet|presentation|drawing|automatic-styles|styles|master-styles|font-face-decls|scripts|settings|meta)|style:(?:style|font-face|page-layout|master-page|default-style)|text:(?:p|h|span|list)|table:table|draw:(?:page|frame))[\s>/]/g;
const FLAT_PARTS_MIN = 8;

const FLAT_GUESS_WINDOW = 262144;
const FLAT_HINT = /<(?:office|style|config|text|table|draw):/;
const LATIN1 = new TextDecoder('latin1');

function headLostFlat(bytes, head) {
  if (!FLAT_HINT.test(head)) return false;
  const wide = LATIN1.decode(bytes.subarray(0, Math.min(bytes.length, FLAT_GUESS_WINDOW)));
  if (wide.includes('PK\u0003\u0004')) return false;
  const found = wide.match(FLAT_PARTS);
  return found !== null && found.length >= FLAT_PARTS_MIN && found.some((tag) => tag.startsWith('<office:') || tag.startsWith('</office:'));
}

export function flatOdfIdentity(bytes) {
  if (!bytes || bytes.length < 40 || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return null;
  const end = Math.min(bytes.length, FLAT_WINDOW);
  let head = '';
  for (let i = 0; i < end; i++) head += String.fromCharCode(bytes[i]);
  const named = FLAT_MIME.exec(head);
  if (!named && !FLAT_ROOT.test(head)) {
    return headLostFlat(bytes, head) ? { kind: 'ODF', flat: true, prefix: 0, mime: null, subtype: null, ext: null, headLost: true } : null;
  }
  const mime = named ? named[1] : null;
  const sub = subtypeOf(mime);
  const rootAt = head.search(FLAT_ROOT);
  const declAt = rootAt === -1 ? -1 : head.lastIndexOf('<?xml', rootAt);
  const start = rootAt === -1 ? 0 : declAt !== -1 && rootAt - declAt < 400 ? declAt : rootAt;
  let blank = true;
  for (let i = 0; i < start && blank; i++) blank = bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0xef || bytes[i] === 0xbb || bytes[i] === 0xbf;
  const unsupported = !sub && mime && OTHER_TYPES.has(mime.slice(MIME_PREFIX.length)) ? true : undefined;
  return { kind: 'ODF', flat: true, prefix: blank ? 0 : start, mime: sub || unsupported ? mime : null, subtype: sub, ext: sub ? FLAT_EXT[ODF_TYPES[sub].family] : null, ...(unsupported ? { unsupported } : {}) };
}
