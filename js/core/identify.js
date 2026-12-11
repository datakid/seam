import { SIG } from './constants.js';
import { odfIdentity, flatOdfIdentity } from './odf/identify.js';

const FULL_SCAN_LIMIT = 64 * 1024 * 1024;

function utf16le(text) {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
}

export function indexOfBytes(bytes, pattern, from = 0, to = bytes.length) {
  const first = pattern[0];
  const last = to - pattern.length;
  let i = bytes.indexOf(first, from);
  while (i !== -1 && i <= last) {
    let match = true;
    for (let k = 1; k < pattern.length; k++) {
      if (bytes[i + k] !== pattern[k]) {
        match = false;
        break;
      }
    }
    if (match) return i;
    i = bytes.indexOf(first, i + 1);
  }
  return -1;
}

export function startsWith(bytes, pattern, at = 0) {
  if (bytes.length < at + pattern.length) return false;
  for (let i = 0; i < pattern.length; i++) if (bytes[at + i] !== pattern[i]) return false;
  return true;
}

function isAllZero(bytes) {
  const n = bytes.length;
  if (n <= FULL_SCAN_LIMIT) {
    for (let i = 0; i < n; i++) if (bytes[i] !== 0) return false;
    return true;
  }
  const samples = 4096;
  for (let k = 0; k < samples; k++) {
    if (bytes[Math.floor((k * (n - 1)) / (samples - 1))] !== 0) return false;
  }
  return true;
}

function latin1(bytes, from, to) {
  let out = '';
  const end = Math.min(to, bytes.length);
  for (let i = from; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function skipLeading(bytes) {
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  return i;
}

const ENC = utf16le('EncryptedPackage');
const WORD = utf16le('WordDocument');
const WORKBOOK = utf16le('Workbook');
const BOOK = utf16le('Book');
const POWERPOINT = utf16le('PowerPoint Document');

function cfbIdentity(bytes) {
  if (indexOfBytes(bytes, ENC) !== -1) return { kind: 'ENCRYPTED_OOXML' };
  if (indexOfBytes(bytes, WORD) !== -1) return { kind: 'LEGACY_DOC', ext: '.doc' };
  if (indexOfBytes(bytes, WORKBOOK) !== -1 || indexOfBytes(bytes, BOOK) !== -1) return { kind: 'LEGACY_XLS', ext: '.xls' };
  if (indexOfBytes(bytes, POWERPOINT) !== -1) return { kind: 'LEGACY_PPT', ext: '.ppt' };
  return { kind: 'CFB_UNKNOWN' };
}

function cfbAfterPrefix(bytes) {
  const to = Math.min(bytes.length, 65536 + SIG.CFB.length);
  const at = indexOfBytes(bytes, SIG.CFB, 1, to);
  return at === -1 ? null : { ...cfbIdentity(bytes), prefix: at, prefixGarbage: at };
}

function rootLike(bytes, at) {
  if (at + 128 > bytes.length || bytes[at + 66] !== 5 || bytes[at + 67] > 1) return false;
  const length = bytes[at + 64] | (bytes[at + 65] << 8);
  if (length < 2 || length > 64 || length % 2 !== 0 || (bytes[at] | bytes[at + 1]) === 0) return false;
  let odd = 0;
  for (let i = 68; i < 80; i += 4) {
    const id = (bytes[at + i] | (bytes[at + i + 1] << 8) | (bytes[at + i + 2] << 16) | (bytes[at + i + 3] << 24)) >>> 0;
    if (id !== 0xffffffff && id > 0xffff) odd++;
  }
  return odd <= 1;
}

function alignedBehind(bytes, at) {
  return bytes.length % 512 !== 0 || (bytes.length - at) % 512 === 0;
}

function cfbWithoutHeader(bytes) {
  for (let at = 512; at + 128 <= bytes.length; at += 512) if (rootLike(bytes, at)) return { ...cfbIdentity(bytes), headerLost: true };
  return null;
}

function fatSector(bytes, at) {
  let first = -1;
  let hits = 0;
  for (let i = 0; i < 128; i++) {
    const p = at + i * 4;
    const rank = ((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0) - i - 1;
    if (rank < 0 || rank % 128 !== 0 || rank >= bytes.length / 512) continue;
    if (first === -1) first = rank;
    if (rank === first) hits++;
  }
  return hits >= 64;
}

function endsAsZip(bytes) {
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) if (startsWith(bytes, SIG.EOCD, at) && at + 22 + (bytes[at + 20] | (bytes[at + 21] << 8)) === bytes.length) return true;
  return false;
}

function cfbWithoutDirectory(bytes) {
  if (bytes.length % 512 !== 0 || endsAsZip(bytes)) return null;
  if (indexOfBytes(bytes, SIG.LOCAL) === -1 && indexOfBytes(bytes, SIG.CENTRAL) === -1) return null;
  for (let at = 512; at + 512 <= bytes.length; at += 512) if (fatSector(bytes, at)) return { kind: 'CFB_UNKNOWN', headerLost: true };
  return null;
}

export function identify(bytes) {
  const n = bytes.length;
  if (n === 0 || isAllZero(bytes)) return { kind: 'EMPTY' };

  if (startsWith(bytes, SIG.CFB)) return cfbIdentity(bytes);

  const odf = odfIdentity(bytes) || flatOdfIdentity(bytes);
  if (odf) return odf;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const a = bytes[2];
    const b = bytes[3];
    if ((a === 3 && b === 4) || (a === 5 && b === 6) || (a === 7 && b === 8)) return { kind: 'ZIP', prefix: 0 };
  }

  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { kind: 'PDF', type: 'PDF' };
  if (startsWith(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66])) return { kind: 'RTF', type: 'RTF' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { kind: 'IMAGE', type: 'PNG' };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: 'IMAGE', type: 'JPEG' };
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { kind: 'IMAGE', type: 'GIF' };

  const lead = skipLeading(bytes);
  const head = latin1(bytes, lead, lead + 512).toLowerCase();
  if (head.startsWith('<html') || head.startsWith('<!doctype html')) {
    const behindPage = cfbAfterPrefix(bytes);
    if (behindPage) return behindPage;
    const packageAt = indexOfBytes(bytes, SIG.LOCAL, 0, Math.min(n, 1024 * 1024));
    if (packageAt > 0) return { kind: 'ZIP', prefix: packageAt, prefixGarbage: packageAt };
    return { kind: 'HTML', type: 'HTML' };
  }
  if (head.startsWith('<?xml')) {
    const probe = latin1(bytes, lead, lead + 16384);
    if (probe.includes('<w:document') || probe.includes('pkg:package')) return { kind: 'FLAT_OPC_XML' };
  }

  const behindPrefix = cfbAfterPrefix(bytes);
  if (behindPrefix && alignedBehind(bytes, behindPrefix.prefix)) return behindPrefix;
  const headless = cfbWithoutHeader(bytes);
  if (headless) return headless;
  const bare = cfbWithoutDirectory(bytes);
  if (bare) return bare;
  const prefixAt = indexOfBytes(bytes, SIG.LOCAL, 0, Math.min(n, 1024 * 1024));
  if (prefixAt > 0) return { kind: 'ZIP', prefix: prefixAt, prefixGarbage: prefixAt };

  const localAt = indexOfBytes(bytes, SIG.LOCAL);
  const centralAt = indexOfBytes(bytes, SIG.CENTRAL);
  if (localAt !== -1 || centralAt !== -1) return { kind: 'ZIP', prefix: 0, damagedStart: true };

  return { kind: 'UNKNOWN' };
}

export const CHIPS = {
  EMPTY: 'EMPTY',
  ENCRYPTED_OOXML: 'CFB',
  LEGACY_DOC: 'DOC',
  LEGACY_XLS: 'XLS',
  LEGACY_PPT: 'PPT',
  CFB_UNKNOWN: 'CFB',
  PDF: 'PDF',
  RTF: 'RTF',
  HTML: 'HTML',
  IMAGE: 'IMAGE',
  FLAT_OPC_XML: 'XML',
  ODF: 'ODF',
  UNKNOWN: 'UNKNOWN',
  ZIP: 'ZIP'
};

export function findTextModeTransfer(bytes) {
  let pairs = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x0a) continue;
    if (i > 0 && bytes[i - 1] === 0x0d) pairs++;
    else return null;
  }
  return pairs >= 4 ? { pairs } : null;
}

export function removeAddedCarriageReturns(bytes) {
  const out = new Uint8Array(bytes.length);
  let at = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) continue;
    out[at++] = bytes[i];
  }
  return out.slice(0, at);
}
