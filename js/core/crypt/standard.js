import { sha1 } from './sha.js';
import { importAes, ecbDecrypt } from './aes.js';
import { passwordBytes, join } from './agile.js';

const BLOCK = 16;
const SPIN = 50000;
const CHUNK = 1 << 24;

export function standardKey(info, password) {
  let h = sha1(join(info.salt, passwordBytes(password)));
  const buffer = new Uint8Array(24);
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < SPIN; i++) {
    view.setUint32(0, i, true);
    buffer.set(h, 4);
    h = sha1(buffer);
  }
  h = sha1(join(h, new Uint8Array(4)));
  const inner = new Uint8Array(64).fill(0x36);
  const outer = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < h.length; i++) {
    inner[i] ^= h[i];
    outer[i] ^= h[i];
  }
  return join(sha1(inner), sha1(outer)).slice(0, info.keyBits / 8);
}

export async function standardOpen(info, password) {
  const bytes = standardKey(info, password);
  const key = await importAes(bytes);
  const verifier = await ecbDecrypt(key, info.verifier);
  const hash = await ecbDecrypt(key, info.verifierHash);
  const expected = sha1(verifier);
  for (let i = 0; i < expected.length; i++) if (expected[i] !== hash[i]) return null;
  return bytes;
}

export async function standardDecrypt(secret, cipher, onProgress, chunk = CHUNK) {
  const key = await importAes(secret);
  const whole = cipher.length - (cipher.length % BLOCK);
  const out = new Uint8Array(whole);
  for (let start = 0; start < whole; start += chunk) {
    const end = Math.min(whole, start + chunk);
    out.set(await ecbDecrypt(key, cipher.subarray(start, end)), start);
    if (onProgress) onProgress(end / whole);
  }
  return out;
}
