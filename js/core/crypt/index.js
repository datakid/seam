import { cryptoAvailable } from './aes.js';
import { parseEncryptionInfo } from './info.js';
import { agileBase, agileOpen, agileIntegrity, agileDecrypt, AGILE_SEGMENT } from './agile.js';
import { standardOpen, standardDecrypt } from './standard.js';

export const DEFAULT_PASSWORD = 'VelvetSweatshop';

const BLOCK = 16;
const HEADER = 8;

export function readInfo(infoBytes) {
  return parseEncryptionInfo(infoBytes);
}

function declaredSize(stream) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const low = view.getUint32(0, true);
  const high = view.getUint32(4, true);
  return high * 4294967296 + low;
}

function zeroLost(plain, holes, unit) {
  let lost = 0;
  const seen = new Set();
  for (const [from, to] of holes) {
    const start = Math.max(0, from - HEADER);
    const end = to - HEADER;
    if (end <= 0) continue;
    const first = Math.floor(start / unit);
    const last = Math.floor((end - 1) / unit);
    for (let index = first; index <= last; index++) {
      if (seen.has(index)) continue;
      seen.add(index);
      plain.fill(0, index * unit, Math.min(plain.length, (index + 1) * unit));
      lost++;
    }
  }
  return lost;
}

export async function decryptPackage(infoBytes, packageStream, password, onProgress) {
  try {
    return await decryptChecked(infoBytes, packageStream, password, onProgress);
  } catch (error) {
    if (error && (error.name === 'NotSupportedError' || error.name === 'DataError')) return { ok: false, reason: 'unsupported' };
    throw error;
  }
}

async function decryptChecked(infoBytes, packageStream, password, onProgress) {
  const progress = onProgress || (() => {});
  if (!cryptoAvailable()) return { ok: false, reason: 'noCrypto' };
  const info = parseEncryptionInfo(infoBytes);
  if (info.kind === 'damaged') return { ok: false, reason: 'damagedInfo' };
  if (info.kind === 'unsupported') return { ok: false, reason: 'unsupported' };
  const stream = packageStream && packageStream.bytes;
  if (!stream || stream.length < HEADER) return { ok: false, reason: 'noPackage' };
  const holes = packageStream.holes || [];
  const cipher = stream.subarray(HEADER);
  let plain;
  let integrity = 'unchecked';
  let unit;
  if (info.kind === 'agile') {
    const base = agileBase(info, password);
    progress(0.4);
    const secret = await agileOpen(info, base);
    if (!secret) return { ok: false, reason: 'wrongPassword' };
    plain = await agileDecrypt(info, secret, cipher, (fraction) => progress(0.4 + 0.5 * fraction));
    unit = AGILE_SEGMENT;
    if (holes.length === 0 && packageStream.complete !== false) integrity = await agileIntegrity(info, secret, stream);
  } else {
    const secret = await standardOpen(info, password);
    progress(0.4);
    if (!secret) return { ok: false, reason: 'wrongPassword' };
    plain = await standardDecrypt(secret, cipher, (fraction) => progress(0.4 + 0.5 * fraction));
    unit = BLOCK;
  }
  const lost = zeroLost(plain, holes, unit);
  const declared = declaredSize(stream);
  const size = Math.min(plain.length, declared);
  progress(1);
  return {
    ok: true,
    bytes: size === plain.length ? plain : plain.subarray(0, size),
    via: info.kind,
    lostUnits: lost,
    unit,
    short: declared > plain.length,
    integrity
  };
}
