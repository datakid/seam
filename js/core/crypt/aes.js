const BLOCK = 16;
const ZERO_IV = new Uint8Array(BLOCK);

function subtle() {
  return globalThis.crypto && globalThis.crypto.subtle ? globalThis.crypto.subtle : null;
}

export function cryptoAvailable() {
  return subtle() !== null;
}

export async function importAes(bytes) {
  try {
    return await subtle().importKey('raw', bytes, 'AES-CBC', false, ['encrypt', 'decrypt']);
  } catch {
    const error = new Error('cipher not supported');
    error.name = 'NotSupportedError';
    throw error;
  }
}

export async function importHmac(bytes, hash) {
  return subtle().importKey('raw', bytes, { name: 'HMAC', hash }, false, ['sign']);
}

export async function hmac(key, data) {
  return new Uint8Array(await subtle().sign('HMAC', key, data));
}

export async function cbcDecrypt(key, iv, data) {
  const whole = data.length - (data.length % BLOCK);
  if (whole === 0) return new Uint8Array(0);
  const body = data.subarray(0, whole);
  const closing = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: body.subarray(whole - BLOCK) }, key, new Uint8Array(0)));
  const joined = new Uint8Array(whole + closing.length);
  joined.set(body);
  joined.set(closing, whole);
  const plain = new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv }, key, joined));
  return plain.length === whole ? plain : plain.subarray(0, whole);
}

export async function ecbDecrypt(key, data) {
  const whole = data.length - (data.length % BLOCK);
  const plain = await cbcDecrypt(key, ZERO_IV, data.subarray(0, whole));
  for (let at = BLOCK; at < whole; at++) plain[at] ^= data[at - BLOCK];
  return plain;
}

export async function segmentedDecrypt(key, data, segmentSize, ivFor, chunkSegments, onProgress) {
  const whole = data.length - (data.length % BLOCK);
  const out = new Uint8Array(whole);
  const chunkBytes = segmentSize * chunkSegments;
  for (let start = 0; start < whole; start += chunkBytes) {
    const end = Math.min(whole, start + chunkBytes);
    const plain = await cbcDecrypt(key, ZERO_IV, data.subarray(start, end));
    for (let at = start; at < end; at += segmentSize) {
      const iv = ivFor(at / segmentSize);
      const limit = Math.min(at + BLOCK, end);
      for (let i = at; i < limit; i++) plain[i - start] ^= (at === start ? 0 : data[i - BLOCK]) ^ iv[i - at];
    }
    out.set(plain, start);
    if (onProgress) onProgress(end / whole);
  }
  return out;
}
