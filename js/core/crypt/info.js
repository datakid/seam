import { parseTree, documentElement, descendants, getAttrLocal } from '../xml-repair.js';
import { HASHES } from './sha.js';

const KEY_BITS = new Set([128, 192, 256]);
const MAX_SPIN = 10000000;
const MAX_SALT = 64;

const STANDARD_ALGORITHMS = { 0x660e: 128, 0x660f: 192, 0x6610: 256 };
const FLAG_CRYPTOAPI = 0x04;
const FLAG_AES = 0x20;
const FLAG_EXTERNAL = 0x10;

export function utf8(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

function base64(value, max) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max * 2) return null;
  try {
    const raw = atob(value.replace(/\s+/g, ''));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function integer(node, name, low, high) {
  const raw = getAttrLocal(node, name);
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return value >= low && value <= high ? value : null;
}

function cipherParams(node, label) {
  const saltSize = integer(node, 'saltSize', 1, MAX_SALT);
  const blockSize = integer(node, 'blockSize', 16, 16);
  const keyBits = integer(node, 'keyBits', 128, 256);
  const hashSize = integer(node, 'hashSize', 1, 64);
  const algorithm = getAttrLocal(node, 'cipherAlgorithm');
  const chaining = getAttrLocal(node, 'cipherChaining');
  const hashName = (getAttrLocal(node, 'hashAlgorithm') || '').toUpperCase().replace('-', '');
  const salt = base64(getAttrLocal(node, 'saltValue'), MAX_SALT);
  if (saltSize === null || blockSize === null || keyBits === null || hashSize === null || !salt) return { error: 'damaged', where: label };
  if (!KEY_BITS.has(keyBits) || salt.length !== saltSize) return { error: 'damaged', where: label };
  if (algorithm !== 'AES' || chaining !== 'ChainingModeCBC' || !HASHES[hashName]) return { error: 'unsupported', where: label };
  if (HASHES[hashName].size !== hashSize) return { error: 'damaged', where: label };
  return { saltSize, blockSize, keyBits, hashSize, hash: HASHES[hashName], hashName, salt };
}

function parseAgile(bytes) {
  const text = utf8(bytes.subarray(8)).replace(/^﻿/, '').replace(/\0+$/, '');
  const root = documentElement(parseTree(text));
  if (!root) return { kind: 'damaged' };
  const keyData = descendants(root, 'keyData')[0];
  const encrypted = descendants(root, 'encryptedKey')[0];
  if (!keyData || !encrypted) return { kind: 'damaged' };
  const data = cipherParams(keyData, 'keyData');
  if (data.error) return { kind: data.error === 'unsupported' ? 'unsupported' : 'damaged' };
  const key = cipherParams(encrypted, 'encryptedKey');
  if (key.error) return { kind: key.error === 'unsupported' ? 'unsupported' : 'damaged' };
  const spin = integer(encrypted, 'spinCount', 0, MAX_SPIN);
  const verifierInput = base64(getAttrLocal(encrypted, 'encryptedVerifierHashInput'), 256);
  const verifierValue = base64(getAttrLocal(encrypted, 'encryptedVerifierHashValue'), 256);
  const keyValue = base64(getAttrLocal(encrypted, 'encryptedKeyValue'), 256);
  if (spin === null || !verifierInput || !verifierValue || !keyValue) return { kind: 'damaged' };
  const integrity = descendants(root, 'dataIntegrity')[0];
  const hmacKey = integrity ? base64(getAttrLocal(integrity, 'encryptedHmacKey'), 256) : null;
  const hmacValue = integrity ? base64(getAttrLocal(integrity, 'encryptedHmacValue'), 256) : null;
  return {
    kind: 'agile',
    data,
    key: { ...key, spin, verifierInput, verifierValue, keyValue },
    integrity: hmacKey && hmacValue ? { hmacKey, hmacValue } : null
  };
}

function parseStandard(bytes, view) {
  if (bytes.length < 12 + 32 + 4 + 16 + 16 + 4) return { kind: 'damaged' };
  const flags = view.getUint32(4, true);
  const headerSize = view.getUint32(8, true);
  if (headerSize < 32 || headerSize > 4096 || 12 + headerSize + 4 + 16 + 16 + 4 + 32 > bytes.length) return { kind: 'damaged' };
  const headerFlags = view.getUint32(12, true);
  const algorithm = view.getUint32(20, true);
  const hashAlgorithm = view.getUint32(24, true);
  const keySize = view.getUint32(28, true);
  const isAes = (flags & FLAG_AES) !== 0 || (headerFlags & FLAG_AES) !== 0;
  if ((flags & FLAG_EXTERNAL) !== 0 || (headerFlags & FLAG_EXTERNAL) !== 0) return { kind: 'unsupported' };
  if (!isAes || !((flags & FLAG_CRYPTOAPI) !== 0 || (headerFlags & FLAG_CRYPTOAPI) !== 0)) return { kind: 'unsupported' };
  const keyBits = STANDARD_ALGORITHMS[algorithm];
  if (keyBits === undefined || keySize !== keyBits || (hashAlgorithm !== 0x8004 && hashAlgorithm !== 0)) return { kind: 'unsupported' };
  const at = 12 + headerSize;
  const saltSize = view.getUint32(at, true);
  if (saltSize !== 16) return { kind: 'damaged' };
  const hashSize = view.getUint32(at + 4 + 16 + 16, true);
  if (hashSize !== 20) return { kind: 'damaged' };
  return {
    kind: 'standard',
    keyBits,
    salt: bytes.slice(at + 4, at + 20),
    verifier: bytes.slice(at + 20, at + 36),
    verifierHash: bytes.slice(at + 40, at + 72)
  };
}

export function parseEncryptionInfo(bytes) {
  if (!bytes || bytes.length < 8) return { kind: 'damaged' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = view.getUint16(0, true);
  const minor = view.getUint16(2, true);
  if (major === 4 && minor === 4) return parseAgile(bytes);
  if ((major === 3 || major === 4) && minor === 3) return { kind: 'unsupported' };
  if (minor === 2 && major >= 2 && major <= 4) return parseStandard(bytes, view);
  return { kind: 'unsupported' };
}
