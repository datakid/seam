import { inflateSync } from '../../vendor/fflate.module.js';
import { crc32 } from './crc32.js';
import { crcShiftOne, multmodp } from './crc-math.js';
import { createBudget, spend, spent } from './budget.js';
import { word, fixed, readDynamic, UNITS, LEN_BASE, LEN_EXTRA, DIST_BASE, DIST_EXTRA } from './inflate-tolerant.js';

const POLY = 0xedb88320;
const PAD = 16;
const SLACK = 65536;
const MAX_OUTPUT = 1 << 24;
const RESYNC_BITS = 4096;
const HEADER_BITS = 4600;
const TOKEN_BITS = 64;
const MAX_HITS = 8;
const NEAR_TOKENS = 4096;
const GATE_SPAN = 2048;
const MAX_MATCH = 258;
const DEAD = -1;
const HARD = -2;
const STEP_COST = 0.1;
const TRIAL_COST = 1;
const BYTE_COST = 0.05;

export function correctionBudget() {
  return createBudget(3000 * UNITS, 12000);
}

function createTokens(size) {
  return { bits: new Int32Array(size), outs: new Int32Array(size), dists: new Int32Array(size), n: 0 };
}

function pushToken(tokens, bit, op, dist) {
  if (tokens.n === tokens.bits.length) {
    for (const key of ['bits', 'outs', 'dists']) {
      const larger = new Int32Array(tokens.n * 2);
      larger.set(tokens[key]);
      tokens[key] = larger;
    }
  }
  tokens.bits[tokens.n] = bit;
  tokens.outs[tokens.n] = op;
  tokens.dists[tokens.n++] = dist;
}

function flip(job, bit) {
  job.src[bit >>> 3] ^= 1 << (bit & 7);
}

function readSymbol(job, tables, pos) {
  const { src, endBit } = job;
  const { lit, dist } = tables;
  const e = lit.t[word(src, pos) & ((1 << lit.bits) - 1)];
  if (e === 0) return -1;
  let np = pos + (e >>> 16);
  const sym = e & 0xffff;
  job.dist = 0;
  if (sym < 256) {
    job.byte = sym;
    job.len = 1;
    return np > endBit ? -1 : np;
  }
  if (sym === 256) {
    job.len = 0;
    return np > endBit ? -1 : np;
  }
  const li = sym - 257;
  if (li >= 29) return -1;
  job.len = LEN_BASE[li] + (word(src, np) & ((1 << LEN_EXTRA[li]) - 1));
  np += LEN_EXTRA[li];
  const de = dist.t[word(src, np) & ((1 << dist.bits) - 1)];
  const ds = de & 0xffff;
  if (de === 0 || ds >= 30) return -1;
  np += de >>> 16;
  job.dist = DIST_BASE[ds] + (word(src, np) & ((1 << DIST_EXTRA[ds]) - 1));
  np += DIST_EXTRA[ds];
  return np > endBit ? -1 : np;
}

function stop(job, bit, op, header) {
  job.failBit = bit;
  job.failHeader = header;
  job.op = op;
  return false;
}

function decodeFrom(job, startBit, startOp, startTables, startFinal, limit, trace) {
  const { src, srcLen, endBit, out, head } = job;
  let pos = startBit;
  let op = startOp;
  let tables = startTables;
  let final = startFinal;
  for (;;) {
    if (tables === null) {
      const start = pos;
      if (start + 3 > endBit) return stop(job, start, op, true);
      const w = word(src, start);
      const type = (w >>> 1) & 3;
      final = (w & 1) === 1;
      const block = { start, op, data: -1, first: trace ? trace.tokens.n : 0, last: -1, tables: null, final, stored: type === 0 };
      if (trace) trace.blocks.push(block);
      if (type === 3) return stop(job, start, op, true);
      if (type === 0) {
        const p = (start + 10) >>> 3;
        if (p + 4 > srcLen) return stop(job, start, op, true);
        const len = src[p] | (src[p + 1] << 8);
        if ((len ^ (src[p + 2] | (src[p + 3] << 8))) !== 0xffff || p + 4 + len > srcLen || op + len > limit) return stop(job, start, op, true);
        out.set(src.subarray(p + 4, p + 4 + len), op);
        block.data = (p + 4) * 8;
        if (trace) pushToken(trace.tokens, block.data, op, -1);
        op += len;
        pos = (p + 4 + len) * 8;
      } else {
        head.pos = start + 3;
        tables = type === 1 ? fixed() : readDynamic(head);
        if (tables === null) return stop(job, start, op, true);
        pos = head.pos;
        block.data = pos;
        block.tables = tables;
      }
    }
    while (tables !== null) {
      if (trace) pushToken(trace.tokens, pos, op, 0);
      const np = readSymbol(job, tables, pos);
      const { len, dist } = job;
      if (np < 0 || dist > op || op + len > limit) return stop(job, pos, op, false);
      if (dist > 0) {
        if (trace) trace.tokens.dists[trace.tokens.n - 1] = dist;
        for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
      } else if (len === 1) {
        out[op++] = job.byte;
      } else {
        tables = null;
      }
      pos = np;
    }
    if (final) {
      if ((pos + 7) >>> 3 !== srcLen) return stop(job, pos, op, false);
      job.op = op;
      return true;
    }
  }
}

function resync(job, tokens, block, token, bit) {
  const { bits, outs } = tokens;
  const from = bits[token];
  let pos = from;
  let op = outs[token];
  let t = token + 1;
  let steps = 0;
  let result = HARD;
  flip(job, bit);
  while (t <= block.last && pos - from <= RESYNC_BITS) {
    if (pos > from && bits[t] === pos) {
      result = t;
      break;
    }
    const np = readSymbol(job, block.tables, pos);
    steps++;
    if (np < 0 || job.dist > op) {
      result = DEAD;
      break;
    }
    if (job.len === 0) break;
    op += job.len;
    pos = np;
    while (t <= block.last && bits[t] < pos) t++;
  }
  flip(job, bit);
  spend(job.budget, steps * STEP_COST);
  job.op = op;
  return result;
}

function staysClean(job, bit, pos, op, tables, final) {
  const { out } = job;
  const limit = Math.max(op, job.gate) + GATE_SPAN;
  if (limit >= job.expected) return true;
  flip(job, bit);
  decodeFrom(job, pos, op, tables, final, limit, null);
  flip(job, bit);
  spend(job.budget, TRIAL_COST + (job.op - op) * BYTE_COST);
  if (job.op + MAX_MATCH < limit) return job.failHeader;
  let at = op - 1;
  while (at >= 0 && out[at] !== 0x3c && out[at] !== 0x3e) at--;
  let inside = at >= 0 && out[at] === 0x3c;
  for (let i = op; i < job.op; i++) {
    if (out[i] === 0x3c) {
      if (inside) return false;
      inside = true;
    } else if (out[i] === 0x3e) {
      inside = false;
    }
  }
  return true;
}

function hasDeclaration(out, length) {
  for (let i = out.indexOf(0x3c); i !== -1 && i + 1 < length; i = out.indexOf(0x3c, i + 1)) if (out[i + 1] === 0x21) return true;
  return false;
}

function attempt(job, bit, pos, op, tables, final) {
  if (job.gate >= 0 && !staysClean(job, bit, pos, op, tables, final)) return false;
  flip(job, bit);
  const done = decodeFrom(job, pos, op, tables, final, job.expected, null);
  flip(job, bit);
  spend(job.budget, TRIAL_COST + (job.op - op) * BYTE_COST);
  if (!done || job.op !== job.expected) return false;
  spend(job.budget, job.expected * BYTE_COST);
  return crc32(job.out.subarray(0, job.expected)) === job.crc;
}

function windowEffect(job, tokens, block, token, bit, end, weights, scratch) {
  const { out } = job;
  const base = tokens.outs[token];
  const until = tokens.outs[end];
  const stopBit = tokens.bits[end];
  let pos = tokens.bits[token];
  let op = base;
  let effect = 0;
  if (until - base > scratch.length) return 0;
  flip(job, bit);
  while (pos < stopBit) {
    pos = readSymbol(job, block.tables, pos);
    const { len, dist } = job;
    for (let k = 0; k < len; k++, op++) {
      const from = op - dist;
      const value = dist === 0 ? job.byte : from < base ? out[from] : scratch[from - base];
      scratch[op - base] = value;
      const change = value ^ out[op];
      if (change !== 0) effect ^= multmodp((change << 24) >>> 0, weights[op]);
    }
  }
  flip(job, bit);
  spend(job.budget, (until - base) * STEP_COST);
  return effect >>> 0;
}

function sweep(job, trace, heads, links, owners, blockOf, delta) {
  const { tokens } = trace;
  const { bits, outs, dists } = tokens;
  const weights = new Uint32Array(job.expected);
  const scratch = new Uint8Array(SLACK);
  const hits = [];
  let weight = POLY;
  for (let p = job.expected - 1; p >= 0; p--) {
    weights[p] = weight;
    weight = crcShiftOne(weight);
  }
  spend(job.budget, job.expected * BYTE_COST);
  for (let i = tokens.n - 1; i >= 0 && hits.length < MAX_HITS; i--) {
    if ((i & 255) === 0 && spent(job.budget)) return hits;
    const start = outs[i];
    const end = i + 1 < tokens.n ? outs[i + 1] : job.expected;
    const dist = dists[i];
    if (dist > 0) {
      for (let q = end - 1; q >= start; q--) weights[q - dist] ^= weights[q];
    } else if (dist < 0) {
      for (let p = start; p < end; p++) {
        let effect = weights[p];
        for (let k = 7; k >= 0; k--) {
          if (effect === delta) hits.push(bits[i] + (p - start) * 8 + k);
          effect = ((effect >>> 1) ^ (effect & 1 ? POLY : 0)) >>> 0;
        }
      }
    }
    for (let bit = heads[i]; bit >= 0; bit = links[bit]) {
      if (windowEffect(job, tokens, blockOf(owners[bit]), owners[bit], bit, i, weights, scratch) === delta) hits.push(bit);
    }
  }
  return hits;
}

function firstAnomaly(out, length) {
  let inside = false;
  for (let i = 0; i < length; i++) {
    if (out[i] === 0x3c) {
      if (inside) return i;
      inside = true;
    } else if (out[i] === 0x3e) {
      if (!inside) return i;
      inside = false;
    }
  }
  return -1;
}

function tokenAt(tokens, op) {
  let lo = 0;
  let hi = tokens.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (tokens.outs[mid] <= op) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function rebuild(job, bit) {
  const fixedBytes = job.src.slice(0, job.srcLen);
  fixedBytes[bit >>> 3] ^= 1 << (bit & 7);
  try {
    const data = inflateSync(fixedBytes);
    return data.length === job.expected && crc32(data) === job.crc ? { data, offset: bit >>> 3 } : null;
  } catch {
    return null;
  }
}

function agreed(job, hits) {
  let chosen = null;
  for (const bit of hits) {
    const made = rebuild(job, bit);
    if (made === null) continue;
    if (chosen === null) chosen = made;
    else if (!made.data.every((value, i) => value === chosen.data[i])) return null;
  }
  return chosen;
}

export function correctDeflateBit(bytes, crc, expected, budget = correctionBudget()) {
  if (bytes.length === 0 || !(expected > 0) || expected > MAX_OUTPUT) return null;
  const srcLen = bytes.length;
  const endBit = srcLen * 8;
  const src = new Uint8Array(srcLen + PAD);
  src.set(bytes);
  const out = new Uint8Array(expected + SLACK);
  const job = { src, srcLen, endBit, out, expected, crc, budget, head: { src, pos: 0, stop: endBit, endBit }, byte: 0, len: 0, dist: 0, op: 0, failBit: 0, failHeader: false, gate: -1 };
  const trace = { tokens: createTokens(Math.max(1024, srcLen)), blocks: [] };
  const complete = decodeFrom(job, 0, 0, null, false, expected + SLACK, trace);
  const { tokens, blocks } = trace;
  const length = job.op;
  const level = complete && length === expected;
  const delta = level ? (crc32(out.subarray(0, expected)) ^ crc) >>> 0 : 0;
  if (level && delta === 0) return null;
  spend(budget, (length + srcLen) * BYTE_COST);
  const edge = complete ? endBit : Math.min(endBit, job.failBit + (job.failHeader ? HEADER_BITS : TOKEN_BITS));
  for (let i = 0; i < blocks.length; i++) blocks[i].last = (i + 1 < blocks.length ? blocks[i + 1].first : tokens.n) - 1;

  const heads = level ? new Int32Array(tokens.n).fill(-1) : null;
  const links = level ? new Int32Array(endBit) : null;
  const owners = level ? new Int32Array(endBit) : null;
  const deferred = [];
  const consider = (bit, pos, op, tables, final) => {
    if (level) {
      deferred.push([bit, pos, op, tables, final]);
      return false;
    }
    return attempt(job, bit, pos, op, tables, final);
  };

  const anomaly = level ? -1 : firstAnomaly(out, length);
  const nearTop = anomaly < 0 || tokens.n === 0 ? -1 : tokenAt(tokens, anomaly);
  const nearLow = nearTop < 0 ? 0 : Math.max(0, nearTop - NEAR_TOKENS);
  if (nearTop >= 0 && out[0] === 0x3c && !hasDeclaration(out, length)) job.gate = anomaly;
  const scan = (b, pass) => {
    const block = blocks[b];
    const blockEnd = b + 1 < blocks.length ? blocks[b + 1].start : edge;
    if (block.tables !== null) {
      const top = Math.min(block.last, pass.high);
      const low = Math.max(block.first, pass.low);
      for (let token = top; token >= low; token--) {
        if (spent(budget)) return DEAD;
        const from = tokens.bits[token];
        const to = token < block.last ? tokens.bits[token + 1] : blockEnd;
        for (let bit = to - 1; bit >= from; bit--) {
          const met = resync(job, tokens, block, token, bit);
          if (met === DEAD) continue;
          if (met >= 0) {
            const shift = job.op - tokens.outs[met];
            if (level) {
              if (shift !== 0) continue;
              owners[bit] = token;
              links[bit] = heads[met];
              heads[met] = bit;
              continue;
            }
            if (complete ? shift !== expected - length : shift === 0) continue;
          }
          if (consider(bit, from, tokens.outs[token], block.tables, block.final)) return bit;
        }
      }
    }
    if (block.first < pass.headLow || block.first > pass.headHigh) return HARD;
    const headerEnd = block.data >= 0 ? block.data : Math.min(edge, blockEnd);
    for (let bit = headerEnd - 1; bit >= block.start; bit--) {
      if (spent(budget)) return DEAD;
      if (consider(bit, block.start, block.op, null, false)) return bit;
    }
    return HARD;
  };
  const passes = nearTop < 0 ? [{ low: 0, high: Infinity, headLow: 0, headHigh: Infinity }] : [
    { low: nearLow, high: nearTop, headLow: Infinity, headHigh: -1 },
    { low: 0, high: nearLow - 1, headLow: 0, headHigh: nearTop },
    { low: nearTop + 1, high: Infinity, headLow: nearTop + 1, headHigh: Infinity }
  ];
  const decoded = passes.length > 1 ? out.slice(0, length) : null;
  for (const pass of passes) {
    if (decoded !== null) out.set(decoded);
    for (let b = blocks.length - 1; b >= 0; b--) {
      const bit = scan(b, pass);
      if (bit === DEAD) return null;
      if (bit >= 0) return rebuild(job, bit);
    }
  }
  if (!level) return null;

  let cursor = blocks.length - 1;
  const blockOf = (token) => {
    while (blocks[cursor].first > token) cursor--;
    while (blocks[cursor].last < token) cursor++;
    return blocks[cursor];
  };
  const hits = sweep(job, trace, heads, links, owners, blockOf, delta);
  if (hits.length > 0) return agreed(job, hits);
  for (const [bit, pos, op, tables, final] of deferred) {
    if (spent(budget)) return null;
    if (attempt(job, bit, pos, op, tables, final)) return rebuild(job, bit);
  }
  return null;
}
