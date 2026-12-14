import { crc32 } from './crc32.js';
import { strictWellFormed } from './xml-strict.js';
import { decodeXml } from './xml-clean.js';

export function correctXmlBit(data, expected) {
  if (!data.length || data.length > 1048576) return null;
  const delta = (crc32(data) ^ expected) >>> 0;
  if (!delta) return null;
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
  if (crc32(bytes) !== expected) return null;
  try {
    const { text } = decodeXml(bytes);
    if (text.includes('\ufffd') || !strictWellFormed(text)?.ok) return null;
    return { data: bytes, offset };
  } catch {
    return null;
  }
}

export function recoverXmlEntries(bytes, strict, entries) {
  if (!strict.eocdFound || strict.parsed !== strict.total) return entries;
  const indexed = new Map();
  for (const entry of strict.entries) indexed.set(entry.name, indexed.has(entry.name) ? null : entry);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let budget = 4194304;
  return entries.map(entry => {
    if (entry.state !== 'crcMismatch' || entry.copy > 0 || entry.rejected || !/\.(xml|rels)$/i.test(entry.name)) return entry;
    const raw = indexed.get(entry.name);
    if (!raw || raw.state !== 'crcMismatch' || raw.expectedSize !== raw.data.length || raw.data.length > budget || raw.data.length > 1048576) return entry;
    const at = raw.lho;
    if (view.getUint16(at + 6, true) & 9 || view.getUint16(at + 8, true) !== raw.method || view.getUint32(at + 14, true) !== raw.crc || view.getUint32(at + 18, true) !== raw.csize || view.getUint32(at + 22, true) !== raw.expectedSize) return entry;
    budget -= raw.data.length;
    const fixed = correctXmlBit(raw.data, raw.crc);
    return fixed ? { ...entry, data: fixed.data, state: 'ok', bitOffset: fixed.offset } : entry;
  });
}
