import { crc32 } from './crc32.js';
import { strictWellFormed } from './xml-strict.js';
import { decodeXml } from './xml-clean.js';
import { correctDeflateBit, correctionBudget } from './flate-correct.js';

const XML_LIMIT = 1048576;
const BINARY_LIMIT = 262144;
const XML_BUDGET = 4194304;
const XML_NAME = /\.(xml|rels)$/i;
const DAMAGED = new Set(['crcMismatch', 'partial', 'unreadable']);

export function correctBit(data, expected) {
  const delta = (crc32(data) ^ expected) >>> 0;
  if (!data.length || !delta) return null;
  let effect = 0xedb88320;
  let position = -1;
  for (let i = data.length * 8 - 1; i >= 0; i--) {
    if (effect === delta) {
      if (position !== -1) return null;
      position = i;
    }
    effect = ((effect >>> 1) ^ ((effect & 1) ? 0xedb88320 : 0)) >>> 0;
  }
  if (position < 0) return null;
  const bytes = new Uint8Array(data);
  const offset = position >>> 3;
  bytes[offset] ^= 1 << (position & 7);
  return crc32(bytes) === expected ? { data: bytes, offset } : null;
}

export function correctXmlBit(data, expected) {
  if (!data.length || data.length > XML_LIMIT) return null;
  const fixed = correctBit(data, expected);
  if (!fixed) return null;
  try {
    const { text } = decodeXml(fixed.data);
    return text.includes('\ufffd') || !strictWellFormed(text)?.ok ? null : fixed;
  } catch {
    return null;
  }
}

function sameRecord(view, at, raw) {
  return at + 12 <= view.byteLength && view.getUint32(at, true) === raw.crc && view.getUint32(at + 4, true) === raw.csize && view.getUint32(at + 8, true) === raw.expectedSize;
}

function confirmedTwice(view, raw) {
  const flags = view.getUint16(raw.lho + 6, true);
  if (flags & 1 || view.getUint16(raw.lho + 8, true) !== raw.method) return false;
  if (!(flags & 8)) return sameRecord(view, raw.lho + 14, raw);
  const end = raw.dataStart + raw.csize;
  return sameRecord(view, end, raw) || (end + 4 <= view.byteLength && view.getUint32(end, true) === 0x08074b50 && sameRecord(view, end + 4, raw));
}

function brokenXml(data) {
  try {
    return strictWellFormed(decodeXml(data).text)?.ok === false;
  } catch {
    return true;
  }
}

function correctStream(bytes, raw, isXml, budget) {
  if (raw.csize > (isXml ? XML_LIMIT : BINARY_LIMIT)) return null;
  const slice = bytes.subarray(raw.dataStart, raw.dataStart + raw.csize);
  let fixed = null;
  if (raw.method === 8) fixed = correctDeflateBit(slice, raw.crc, raw.expectedSize, budget);
  else if (raw.csize === raw.expectedSize) fixed = correctBit(slice, raw.crc);
  return fixed && !(isXml && brokenXml(fixed.data)) ? fixed : null;
}

export function recoverBitEntries(bytes, strict, entries) {
  if (!strict.eocdFound || strict.parsed !== strict.total) return entries;
  const indexed = new Map();
  for (const entry of strict.entries) indexed.set(entry.name, indexed.has(entry.name) ? null : entry);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const budget = correctionBudget();
  let xmlBudget = XML_BUDGET;
  return entries.map((entry) => {
    if (!DAMAGED.has(entry.state) || entry.copy > 0) return entry;
    const raw = indexed.get(entry.name);
    if (!raw || !DAMAGED.has(raw.state) || raw.dataStart === undefined || !confirmedTwice(view, raw)) return entry;
    const isXml = XML_NAME.test(entry.name);
    const repaired = { ...entry, state: 'ok', expectedSize: raw.expectedSize, holes: undefined, whole: undefined, rejected: 0, checksum: undefined };
    if (isXml && raw.state === 'crcMismatch' && raw.expectedSize === raw.data.length && raw.data.length <= Math.min(xmlBudget, XML_LIMIT)) {
      xmlBudget -= raw.data.length;
      const fixed = correctXmlBit(raw.data, raw.crc);
      if (fixed) return { ...repaired, data: fixed.data, bitOffset: fixed.offset };
    }
    const fixed = correctStream(bytes, raw, isXml, budget);
    return fixed ? { ...repaired, data: fixed.data, streamOffset: raw.dataStart + fixed.offset } : entry;
  });
}
