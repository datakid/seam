import { buildCfb } from './support/reach/cfb-build.mjs';

const S = () => globalThis.crypto.subtle;
const BLOCK_VERIFIER_INPUT = Uint8Array.of(0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79);
const BLOCK_VERIFIER_VALUE = Uint8Array.of(0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e);
const BLOCK_KEY = Uint8Array.of(0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6);
const BLOCK_HMAC_KEY = Uint8Array.of(0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6);
const BLOCK_HMAC_VALUE = Uint8Array.of(0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33);
const HASH_NAMES = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA384: 'SHA-384', SHA512: 'SHA-512' };
const HASH_SIZES = { SHA1: 20, SHA256: 32, SHA384: 48, SHA512: 64 };

export const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const utf16 = (text) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 255;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
};

const u32 = (value) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
};

const bytesOf = (seed, length) => {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
};

const digest = async (name, data) => new Uint8Array(await S().digest(HASH_NAMES[name], data));

const fit = (bytes, size) => {
  if (bytes.length >= size) return bytes.slice(0, size);
  const out = new Uint8Array(size).fill(0x36);
  out.set(bytes);
  return out;
};

async function cbcEncrypt(keyBytes, iv, data) {
  const key = await S().importKey('raw', keyBytes, 'AES-CBC', false, ['encrypt']);
  const full = new Uint8Array(await S().encrypt({ name: 'AES-CBC', iv }, key, data));
  return full.slice(0, data.length);
}

async function ecbEncrypt(keyBytes, data) {
  const key = await S().importKey('raw', keyBytes, 'AES-CBC', false, ['encrypt']);
  const out = new Uint8Array(data.length);
  const zero = new Uint8Array(16);
  for (let at = 0; at < data.length; at += 16) {
    const full = new Uint8Array(await S().encrypt({ name: 'AES-CBC', iv: zero }, key, data.subarray(at, at + 16)));
    out.set(full.subarray(0, 16), at);
  }
  return out;
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));

const padTo = (bytes, multiple) => {
  const size = Math.ceil(bytes.length / multiple) * multiple;
  if (size === bytes.length) return bytes;
  const out = new Uint8Array(size);
  out.set(bytes);
  return out;
};

function container(info, stream, extra) {
  const items = [
    { path: 'EncryptionInfo', data: info },
    { path: 'EncryptedPackage', data: stream },
    ...(extra || [])
  ];
  return buildCfb(items);
}

export async function agileFile(plain, password, options = {}) {
  const hash = options.hash || 'SHA512';
  const keyBits = options.keyBits || 256;
  const spin = options.spin === undefined ? 200 : options.spin;
  const dataSalt = bytesOf(11, 16);
  const keySalt = bytesOf(12, 16);
  const secret = bytesOf(13, keyBits / 8);
  const verifierInput = bytesOf(14, 16);
  const hashSize = HASH_SIZES[hash];

  let h = await digest(hash, join(keySalt, utf16(password)));
  for (let i = 0; i < spin; i++) h = await digest(hash, join(u32(i), h));
  const keyFor = async (block) => fit(await digest(hash, join(h, block)), keyBits / 8);
  const encryptedVerifierHashInput = await cbcEncrypt(await keyFor(BLOCK_VERIFIER_INPUT), keySalt, verifierInput);
  const verifierHash = padTo(await digest(hash, verifierInput), 16);
  const encryptedVerifierHashValue = await cbcEncrypt(await keyFor(BLOCK_VERIFIER_VALUE), keySalt, verifierHash);
  const encryptedKeyValue = await cbcEncrypt(await keyFor(BLOCK_KEY), keySalt, padTo(secret, 16));

  const segments = [];
  const count = Math.max(1, Math.ceil(plain.length / 4096));
  for (let index = 0; index < count; index++) {
    const slice = padTo(plain.subarray(index * 4096, index * 4096 + 4096), 16);
    const iv = fit(await digest(hash, join(dataSalt, u32(index))), 16);
    segments.push(await cbcEncrypt(secret, iv, slice));
  }
  const size = new Uint8Array(8);
  new DataView(size.buffer).setUint32(0, plain.length, true);
  const stream = join(size, ...segments);

  let integrity = '';
  if (options.integrity !== false) {
    const hmacSalt = bytesOf(15, hashSize);
    const blockIv = async (block) => fit(await digest(hash, join(dataSalt, block)), 16);
    const encryptedHmacKey = await cbcEncrypt(secret, await blockIv(BLOCK_HMAC_KEY), padTo(hmacSalt, 16));
    const hmacKey = await S().importKey('raw', hmacSalt, { name: 'HMAC', hash: HASH_NAMES[hash] }, false, ['sign']);
    const value = new Uint8Array(await S().sign('HMAC', hmacKey, stream));
    const encryptedHmacValue = await cbcEncrypt(secret, await blockIv(BLOCK_HMAC_VALUE), padTo(value, 16));
    integrity = `<dataIntegrity encryptedHmacKey="${b64(encryptedHmacKey)}" encryptedHmacValue="${b64(encryptedHmacValue)}"/>`;
  }

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"><keyData saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${hashSize}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${hash}" saltValue="${b64(dataSalt)}"/>${integrity}<keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="${spin}" saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${hashSize}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${hash}" saltValue="${b64(keySalt)}" encryptedVerifierHashInput="${b64(encryptedVerifierHashInput)}" encryptedVerifierHashValue="${b64(encryptedVerifierHashValue)}" encryptedKeyValue="${b64(encryptedKeyValue)}"/></keyEncryptor></keyEncryptors></encryption>`;
  const info = join(Uint8Array.of(4, 0, 4, 0, 0x40, 0, 0, 0), new TextEncoder().encode(xml));
  const built = container(info, stream);
  return { bytes: built.bytes, map: built.map, info, stream, plain };
}

export async function standardFile(plain, password, options = {}) {
  const keyBits = options.keyBits || 128;
  const salt = bytesOf(21, 16);
  let h = await digest('SHA1', join(salt, utf16(password)));
  for (let i = 0; i < 50000; i++) h = await digest('SHA1', join(u32(i), h));
  h = await digest('SHA1', join(h, u32(0)));
  const inner = new Uint8Array(64).fill(0x36);
  const outer = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < 20; i++) {
    inner[i] ^= h[i];
    outer[i] ^= h[i];
  }
  const key = join(await digest('SHA1', inner), await digest('SHA1', outer)).slice(0, keyBits / 8);
  const verifier = bytesOf(22, 16);
  const encryptedVerifier = await ecbEncrypt(key, verifier);
  const encryptedVerifierHash = await ecbEncrypt(key, padTo(await digest('SHA1', verifier), 16));

  const cipher = await ecbEncrypt(key, padTo(plain, 16));
  const size = new Uint8Array(8);
  new DataView(size.buffer).setUint32(0, plain.length, true);
  const stream = join(size, cipher);

  const csp = utf16('Microsoft Enhanced RSA and AES Cryptographic Provider\0');
  const header = new Uint8Array(32 + csp.length);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, 0x24, true);
  hv.setUint32(4, 0, true);
  hv.setUint32(8, keyBits === 128 ? 0x660e : keyBits === 192 ? 0x660f : 0x6610, true);
  hv.setUint32(12, 0x8004, true);
  hv.setUint32(16, keyBits, true);
  hv.setUint32(20, 0x18, true);
  header.set(csp, 32);
  const verifierBlock = join(u32(16), salt, encryptedVerifier, u32(20), encryptedVerifierHash);
  const info = join(Uint8Array.of(4, 0, 2, 0), u32(0x24), u32(header.length), header, verifierBlock);
  const built = container(info, stream);
  return { bytes: built.bytes, map: built.map, info, stream, plain };
}

export function customInfo(version, rest = new Uint8Array(16)) {
  return join(Uint8Array.of(version[0], 0, version[1], 0), rest);
}

export function withInfo(info, stream) {
  return container(info, stream).bytes;
}
