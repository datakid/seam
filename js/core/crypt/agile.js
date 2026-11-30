import { importAes, importHmac, hmac, cbcDecrypt, segmentedDecrypt } from './aes.js';

const VERIFIER_INPUT = Uint8Array.of(0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79);
const VERIFIER_VALUE = Uint8Array.of(0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e);
const KEY_VALUE = Uint8Array.of(0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6);
const HMAC_KEY = Uint8Array.of(0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6);
const HMAC_VALUE = Uint8Array.of(0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33);
const SEGMENT = 4096;
const BLOCK = 16;
const CHUNK_SEGMENTS = 2048;

export function passwordBytes(password) {
  const out = new Uint8Array(password.length * 2);
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = code >> 8;
  }
  return out;
}

export function join(...parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function fit(bytes, size) {
  if (bytes.length >= size) return bytes.slice(0, size);
  const out = new Uint8Array(size).fill(0x36);
  out.set(bytes);
  return out;
}

function counter(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

export function agileBase(info, password) {
  const key = info.key;
  let h = key.hash.fn(join(key.salt, passwordBytes(password)));
  const buffer = new Uint8Array(4 + key.hash.size);
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < key.spin; i++) {
    view.setUint32(0, i, true);
    buffer.set(h, 4);
    h = key.hash.fn(buffer);
  }
  return h;
}

function keyFor(info, base, block) {
  return fit(info.key.hash.fn(join(base, block)), info.key.keyBits / 8);
}

export async function agileOpen(info, base) {
  const key = info.key;
  const iv = fit(key.salt, BLOCK);
  const input = await cbcDecrypt(await importAes(keyFor(info, base, VERIFIER_INPUT)), iv, key.verifierInput);
  const value = await cbcDecrypt(await importAes(keyFor(info, base, VERIFIER_VALUE)), iv, key.verifierValue);
  if (input.length < key.saltSize || value.length < key.hashSize) return null;
  const expected = key.hash.fn(input.subarray(0, key.saltSize));
  for (let i = 0; i < key.hashSize; i++) if (expected[i] !== value[i]) return null;
  const secret = await cbcDecrypt(await importAes(keyFor(info, base, KEY_VALUE)), iv, key.keyValue);
  const need = info.data.keyBits / 8;
  return secret.length >= need ? secret.slice(0, need) : null;
}

function blockIv(info, block) {
  return fit(info.data.hash.fn(join(info.data.salt, block)), BLOCK);
}

export async function agileIntegrity(info, secret, stream) {
  if (!info.integrity) return 'unchecked';
  const aes = await importAes(secret);
  const saltBytes = await cbcDecrypt(aes, blockIv(info, HMAC_KEY), info.integrity.hmacKey);
  const expected = await cbcDecrypt(aes, blockIv(info, HMAC_VALUE), info.integrity.hmacValue);
  const size = info.data.hashSize;
  if (saltBytes.length < size || expected.length < size) return 'unchecked';
  const actual = await hmac(await importHmac(saltBytes.subarray(0, size), info.data.hash.subtle), stream);
  for (let i = 0; i < size; i++) if (actual[i] !== expected[i]) return 'mismatch';
  return 'ok';
}

export async function agileDecrypt(info, secret, cipher, onProgress, chunkSegments = CHUNK_SEGMENTS) {
  const aes = await importAes(secret);
  const salt = info.data.salt;
  const ivFor = (index) => fit(info.data.hash.fn(join(salt, counter(index))), BLOCK);
  return segmentedDecrypt(aes, cipher, SEGMENT, ivFor, chunkSegments, onProgress);
}

export const AGILE_SEGMENT = SEGMENT;
