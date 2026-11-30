const PRIMES = [];
for (let n = 2; PRIMES.length < 80; n++) {
  let prime = true;
  for (const p of PRIMES) {
    if (p * p > n) break;
    if (n % p === 0) {
      prime = false;
      break;
    }
  }
  if (prime) PRIMES.push(n);
}

function integerRoot(value, degree) {
  let low = 0n;
  let high = 1n << (BigInt(Math.ceil(bitLength(value) / degree)) + 1n);
  while (low < high) {
    const mid = (low + high + 1n) >> 1n;
    if (mid ** BigInt(degree) <= value) low = mid;
    else high = mid - 1n;
  }
  return low;
}

function bitLength(value) {
  return value.toString(2).length;
}

function fraction(prime, degree, bits) {
  const root = integerRoot(BigInt(prime) << BigInt(bits * degree), degree);
  return root & ((1n << BigInt(bits)) - 1n);
}

const K256 = Uint32Array.from({ length: 64 }, (_, i) => Number(fraction(PRIMES[i], 3, 32)));
const IV256 = Uint32Array.from({ length: 8 }, (_, i) => Number(fraction(PRIMES[i], 2, 32)));
const K512_HI = new Uint32Array(80);
const K512_LO = new Uint32Array(80);
for (let i = 0; i < 80; i++) {
  const value = fraction(PRIMES[i], 3, 64);
  K512_HI[i] = Number(value >> 32n);
  K512_LO[i] = Number(value & 0xffffffffn);
}

function ivPair(offset) {
  const hi = new Uint32Array(8);
  const lo = new Uint32Array(8);
  for (let i = 0; i < 8; i++) {
    const value = fraction(PRIMES[offset + i], 2, 64);
    hi[i] = Number(value >> 32n);
    lo[i] = Number(value & 0xffffffffn);
  }
  return { hi, lo };
}

const IV512 = ivPair(0);
const IV384 = ivPair(8);

function padded(data, block, lengthBytes) {
  const length = data.length;
  const total = Math.ceil((length + 1 + lengthBytes) / block) * block;
  const buffer = new Uint8Array(total);
  buffer.set(data);
  buffer[length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(total - 8, Math.floor(length / 0x20000000) >>> 0);
  view.setUint32(total - 4, (length << 3) >>> 0);
  return { buffer, view, total };
}

function rotl(value, bits) {
  return (value << bits) | (value >>> (32 - bits));
}

export function sha1(data) {
  const { view, total } = padded(data, 64, 8);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let offset = 0; offset < total; offset += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + t * 4);
    for (let t = 16; t < 80; t++) w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let t = 0; t < 80; t++) {
      let f;
      let k;
      if (t < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (t < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (t < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[t]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((value, i) => outView.setUint32(i * 4, value >>> 0));
  return out;
}

export function sha256(data) {
  const { view, total } = padded(data, 64, 8);
  const h = Uint32Array.from(IV256);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < total; offset += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + t * 4);
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15];
      const y = w[t - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let t = 0; t < 64; t++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + K256[t] + w[t]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i]);
  return out;
}

const wHi = new Uint32Array(80);
const wLo = new Uint32Array(80);

function sha512Core(data, iv, size) {
  const { view, total } = padded(data, 128, 16);
  const hHi = Uint32Array.from(iv.hi);
  const hLo = Uint32Array.from(iv.lo);
  for (let offset = 0; offset < total; offset += 128) {
    for (let t = 0; t < 16; t++) {
      wHi[t] = view.getUint32(offset + t * 8);
      wLo[t] = view.getUint32(offset + t * 8 + 4);
    }
    for (let t = 16; t < 80; t++) {
      const xh = wHi[t - 15];
      const xl = wLo[t - 15];
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
      const s0l = (((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25))) >>> 0;
      const yh = wHi[t - 2];
      const yl = wLo[t - 2];
      const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6);
      const s1l = (((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26))) >>> 0;
      const lo0 = wLo[t - 16] + s0l;
      const lo1 = (lo0 >>> 0) + wLo[t - 7];
      const lo2 = (lo1 >>> 0) + s1l;
      const carry = Math.floor(lo0 / 4294967296) + Math.floor(lo1 / 4294967296) + Math.floor(lo2 / 4294967296);
      wLo[t] = lo2 >>> 0;
      wHi[t] = (wHi[t - 16] + s0h + wHi[t - 7] + s1h + carry) >>> 0;
    }
    let ah = hHi[0];
    let al = hLo[0];
    let bh = hHi[1];
    let bl = hLo[1];
    let ch = hHi[2];
    let cl = hLo[2];
    let dh = hHi[3];
    let dl = hLo[3];
    let eh = hHi[4];
    let el = hLo[4];
    let fh = hHi[5];
    let fl = hLo[5];
    let gh = hHi[6];
    let gl = hLo[6];
    let hh = hHi[7];
    let hl = hLo[7];
    for (let t = 0; t < 80; t++) {
      const s1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
      const s1l = (((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23))) >>> 0;
      const chh = (eh & fh) ^ (~eh & gh);
      const chl = ((el & fl) ^ (~el & gl)) >>> 0;
      const l0 = hl + s1l;
      const l1 = (l0 >>> 0) + chl;
      const l2 = (l1 >>> 0) + K512_LO[t];
      const l3 = (l2 >>> 0) + wLo[t];
      const c1 = Math.floor(l0 / 4294967296) + Math.floor(l1 / 4294967296) + Math.floor(l2 / 4294967296) + Math.floor(l3 / 4294967296);
      const t1l = l3 >>> 0;
      const t1h = (hh + s1h + chh + K512_HI[t] + wHi[t] + c1) >>> 0;
      const s0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
      const s0l = (((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25))) >>> 0;
      const mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch);
      const mjl = ((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0;
      const m0 = s0l + mjl;
      const t2l = m0 >>> 0;
      const t2h = (s0h + mjh + Math.floor(m0 / 4294967296)) >>> 0;
      hh = gh;
      hl = gl;
      gh = fh;
      gl = fl;
      fh = eh;
      fl = el;
      const e0 = dl + t1l;
      el = e0 >>> 0;
      eh = (dh + t1h + Math.floor(e0 / 4294967296)) >>> 0;
      dh = ch;
      dl = cl;
      ch = bh;
      cl = bl;
      bh = ah;
      bl = al;
      const a0 = t1l + t2l;
      al = a0 >>> 0;
      ah = (t1h + t2h + Math.floor(a0 / 4294967296)) >>> 0;
    }
    const pairs = [[ah, al], [bh, bl], [ch, cl], [dh, dl], [eh, el], [fh, fl], [gh, gl], [hh, hl]];
    for (let i = 0; i < 8; i++) {
      const sum = hLo[i] + pairs[i][1];
      hLo[i] = sum >>> 0;
      hHi[i] = (hHi[i] + pairs[i][0] + Math.floor(sum / 4294967296)) >>> 0;
    }
  }
  const out = new Uint8Array(64);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 8, hHi[i]);
    outView.setUint32(i * 8 + 4, hLo[i]);
  }
  return out.subarray(0, size).slice();
}

export function sha512(data) {
  return sha512Core(data, IV512, 64);
}

export function sha384(data) {
  return sha512Core(data, IV384, 48);
}

export const HASHES = {
  SHA1: { fn: sha1, size: 20, subtle: 'SHA-1' },
  SHA256: { fn: sha256, size: 32, subtle: 'SHA-256' },
  SHA384: { fn: sha384, size: 48, subtle: 'SHA-384' },
  SHA512: { fn: sha512, size: 64, subtle: 'SHA-512' }
};
