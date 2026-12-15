const WORD_97 = 0xa5ec;
const FIB_FIRST_97 = 0xc1;
const FLAG_COMPLEX = 0x0004;
const FLAG_ENCRYPTED = 0x0100;
const FLAG_TABLE_1 = 0x0200;
const PAIR_CLX = 33;
const PAIR_FTN_REF = 2;
const PAIR_FTN_TXT = 3;
const PAIR_END_REF = 46;
const PAIR_END_TXT = 47;
const MAX_NOTES = 100000;
const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const MAX_PIECES = 1 << 20;
const MAX_SCAN_CHARS = 16 * 1024 * 1024;
const MIN_RUN = 24;
const ZERO_RUN = 16;
const FIB_END = 0x200;
const FIB_ZERO_RUN = 128;
const SECTOR = 512;
const NOISE_DISTINCT = 208;
const METADATA = /<\/?[A-Za-z][\w-]*:[\w-]+|<\?xpacket|xmlns[:=]|\bICC profile\b/;

const NARROW = new TextDecoder('windows-1252');
const DECODERS = new Map([['windows-1252', NARROW]]);

const LANGUAGE_CHARSETS = new Map([
  [0x04, 'gbk'], [0x11, 'shift_jis'], [0x12, 'euc-kr'], [0x19, 'windows-1251'], [0x22, 'windows-1251'], [0x23, 'windows-1251'], [0x02, 'windows-1251'],
  [0x08, 'windows-1253'], [0x1f, 'windows-1254'], [0x0d, 'windows-1255'], [0x01, 'windows-1256'], [0x25, 'windows-1257'], [0x26, 'windows-1257'], [0x27, 'windows-1257'],
  [0x05, 'windows-1250'], [0x0e, 'windows-1250'], [0x15, 'windows-1250'], [0x18, 'windows-1250'], [0x1b, 'windows-1250'], [0x24, 'windows-1250'], [0x1a, 'windows-1250'],
  [0x1e, 'windows-874'], [0x2a, 'windows-1258']
]);

const FONT_CHARSETS = new Map([[204, 'windows-1251'], [161, 'windows-1253'], [162, 'windows-1254'], [163, 'windows-1258'], [177, 'windows-1255'], [178, 'windows-1256'], [186, 'windows-1257'], [238, 'windows-1250'], [222, 'windows-874'], [128, 'shift_jis'], [129, 'euc-kr'], [134, 'gbk'], [136, 'big5']]);

const DOUBLE_BYTE = new Set(['gbk', 'big5', 'shift_jis', 'euc-kr']);

const FAR_EAST_IDENT = new Map([[0xa697, 'shift_jis'], [0xa698, 'euc-kr'], [0xa699, 'gbk'], [0xa69a, 'big5']]);

function fontCharsets(word) {
  const fc = u32(word, 0xd0);
  const lcb = u32(word, 0xd4);
  const found = [];
  if (fc < 0x40 || lcb < 8 || fc + lcb > word.length) return found;
  let at = fc + 2;
  const end = fc + lcb;
  while (at < end) {
    const size = word[at];
    if (size < 6 || at + 1 + size > end) break;
    const label = FONT_CHARSETS.get(word[at + 4]);
    if (label) found.push(label);
    at += 1 + size;
  }
  return found;
}

function fontTableLost(word, holes, zeros) {
  const fc = u32(word, 0xd0);
  const lcb = u32(word, 0xd4);
  const touches = (list, a, b, size) => list.some(([x, y]) => y - x >= size && x < b && y > a);
  if (touches(holes, 0xd0, 0xd8, 1) || touches(zeros, 0xd0, 0xd8, FIB_ZERO_RUN)) return true;
  if (lcb < 8) return false;
  if (fc < 0x40 || fc + lcb > word.length) return true;
  return touches(holes, fc, fc + lcb, 1) || touches(zeros, fc, fc + lcb - 1, 1);
}

function highShare(word, from, to) {
  const end = Math.min(to, word.length);
  if (from < 0 || end <= from) return 0;
  let high = 0;
  for (let i = from; i < end; i++) if (word[i] >= 0x80) high++;
  return high / (end - from);
}

function word6Charset(word, fcMin, fcMac) {
  if (u16(word, 0x14) === 0x100) return 'macintosh';
  const lang = charsetFor(u16(word, 0x06));
  const candidates = [...fontCharsets(word), lang].filter((c) => c !== 'windows-1252');
  const single = candidates.find((c) => !DOUBLE_BYTE.has(c));
  const double = candidates.find((c) => DOUBLE_BYTE.has(c));
  const plausible = double && highShare(word, fcMin, fcMac) >= 0.25;
  if (double && plausible && (!single || candidates.indexOf(double) < candidates.indexOf(single))) return double;
  return single || (plausible ? double : 'windows-1252');
}

function charsetFor(lid) {
  if (lid === 0x0404 || lid === 0x0c04 || lid === 0x1404) return 'big5';
  return LANGUAGE_CHARSETS.get(lid & 0xff) || 'windows-1252';
}

function decoderFor(label) {
  if (!DECODERS.has(label)) {
    try {
      DECODERS.set(label, new TextDecoder(label));
    } catch {
      DECODERS.set(label, NARROW);
    }
  }
  return DECODERS.get(label);
}
const WIDE = new TextDecoder('utf-16le');

export const DOC_CODES = ['DOC_TEXT_LOST', 'DOC_TABLE_OTHER', 'DOC_TEXT_SCANNED', 'DOC_TEXT_SHORT', 'DOC_CODEPAGE_GUESSED'];

function u16(bytes, at) {
  return at >= 0 && at + 2 <= bytes.length ? bytes[at] | (bytes[at + 1] << 8) : 0;
}

function u32(bytes, at) {
  return at >= 0 && at + 4 <= bytes.length ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0 : 0;
}

function sortedHoles(holes) {
  return (holes || []).filter((h) => h && h[1] > h[0]).map((h) => [h[0], h[1]]).sort((a, b) => a[0] - b[0]);
}

function mergeHoles(list) {
  const out = [];
  for (const [a, b] of list.slice().sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

function noisySectors(word) {
  const out = [];
  const seen = new Uint8Array(256);
  for (let from = 0; from + SECTOR <= word.length; from += SECTOR) {
    seen.fill(0);
    let distinct = 0;
    for (let i = from; i < from + SECTOR; i++) {
      if (seen[word[i]] === 0) {
        seen[word[i]] = 1;
        distinct++;
      }
    }
    if (distinct >= NOISE_DISTINCT) out.push([from, from + SECTOR]);
  }
  return out;
}

const WORD_CHARS = /[\p{L}\p{N}]{3,}|([_.=*\-])\1{2,}/gu;

function wordy(text) {
  let covered = 0;
  for (const m of text.matchAll(WORD_CHARS)) covered += m[0].length;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09) covered++;
  return covered >= text.length * 0.6;
}

function foreign(text) {
  if (METADATA.test(text)) return true;
  if (text.length < 8) return false;
  const seen = new Map();
  let visible = 0;
  let top = 0;
  let topCode = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x20 || c === 0x09) continue;
    visible++;
    const k = (seen.get(c) || 0) + 1;
    seen.set(c, k);
    if (k > top) {
      top = k;
      topCode = c;
    }
  }
  return visible >= 8 && topCode >= 0x80 && top >= visible * 0.6;
}

function zeroRuns(word) {
  const runs = [];
  let from = -1;
  for (let i = 0; i <= word.length; i++) {
    const zero = i < word.length && word[i] === 0;
    if (zero && from < 0) from = i;
    if (!zero && from >= 0) {
      if (i - from >= ZERO_RUN) runs.push([from, i]);
      from = -1;
    }
  }
  return runs;
}

function parseFib(word, holes, zeros) {
  if (word.length < 0x40) return null;
  const ident = u16(word, 0);
  const nFib = u16(word, 2);
  const flags = u16(word, 0x0a);
  const fib = { ident, nFib, flags, encrypted: (flags & FLAG_ENCRYPTED) !== 0, complex: (flags & FLAG_COMPLEX) !== 0, table: (flags & FLAG_TABLE_1) !== 0 ? '1Table' : '0Table', word97: false };
  if (ident !== WORD_97 || nFib < FIB_FIRST_97) {
    fib.fcMin = u32(word, 0x18);
    fib.fcMac = u32(word, 0x1c);
    fib.charset = word6Charset(word, fib.fcMin, fib.fcMac);
    fib.charsetGuessed = fib.charset === 'windows-1252' && fontTableLost(word, holes, zeros);
    fib.fareast = ident >= 0xa697 && ident <= 0xa69a;
    if (fib.fareast) {
      const language = charsetFor(u16(word, 0x06));
      const declared = [language, ...fontCharsets(word)].find((c) => DOUBLE_BYTE.has(c));
      fib.charset = declared || FAR_EAST_IDENT.get(ident);
      fib.charsetGuessed = !DOUBLE_BYTE.has(language) && fontTableLost(word, holes, zeros);
    }
    fib.fcClx = u32(word, 0x160);
    fib.lcbClx = u32(word, 0x164);
    fib.ccp = { text: u32(word, 0x34), ftn: u32(word, 0x38), hdd: u32(word, 0x3c), mcr: u32(word, 0x40), atn: u32(word, 0x44), edn: u32(word, 0x48), txbx: u32(word, 0x4c), hdrTxbx: u32(word, 0x50) };
    fib.valid = ident === 0xa5dc || (nFib >= 0x62 && nFib < FIB_FIRST_97);
    return fib;
  }
  fib.word97 = true;
  const csw = u16(word, 32);
  const rgLw = 34 + csw * 2 + 2;
  const cslw = u16(word, 34 + csw * 2);
  const lw = (i) => (i < cslw ? u32(word, rgLw + i * 4) : 0);
  fib.ccp = { text: lw(3), ftn: lw(4), hdd: lw(5), mcr: lw(6), atn: lw(7), edn: lw(8), txbx: lw(9), hdrTxbx: lw(10) };
  const countAt = rgLw + cslw * 4;
  const pairs = u16(word, countAt);
  const blob = countAt + 2;
  fib.fcMin = u32(word, 0x18);
  fib.fcMac = u32(word, 0x1c);
  fib.fcClx = PAIR_CLX < pairs ? u32(word, blob + PAIR_CLX * 8) : 0;
  fib.lcbClx = PAIR_CLX < pairs ? u32(word, blob + PAIR_CLX * 8 + 4) : 0;
  fib.pair = (index) => (index < pairs ? { fc: u32(word, blob + index * 8), lcb: u32(word, blob + index * 8 + 4) } : null);
  fib.valid = true;
  return fib;
}

function roman(n) {
  let out = '';
  for (const [value, text] of ROMAN) {
    while (n >= value) {
      out += text;
      n -= value;
    }
  }
  return out;
}

function cpList(table, pair, count, limit) {
  if (!pair || !pair.lcb || pair.fc + pair.lcb > table.length) return null;
  let n = count;
  if (n === undefined) {
    if ((pair.lcb - 4) % 6 !== 0) return null;
    n = (pair.lcb - 4) / 6;
  }
  if (n < 1 || n > MAX_NOTES || pair.fc + (n + 1) * 4 > table.length) return null;
  const out = [];
  let previous = -1;
  for (let i = 0; i < n; i++) {
    const cp = u32(table, pair.fc + i * 4);
    if (cp <= previous || cp >= limit) return null;
    out.push(cp);
    previous = cp;
  }
  return out;
}

function storyLabels(starts, label) {
  return () => {
    let k = 0;
    const used = new Set();
    return (cp) => {
      while (k + 1 < starts.length && starts[k + 1] <= cp) k++;
      if (cp < starts[0] || used.has(k)) return null;
      used.add(k);
      return label(k + 1);
    };
  };
}

function refLabels(map) {
  return () => {
    const used = new Set();
    return (cp) => {
      const at = map.has(cp) ? cp : map.has(cp + 1) ? cp + 1 : -1;
      if (at < 0 || used.has(at)) return null;
      used.add(at);
      return map.get(at);
    };
  };
}

function noteMarks(table, fib) {
  const out = { main: null, footnotes: null, endnotes: null };
  if (!table || !fib.pair) return out;
  const refsAt = new Map();
  const kinds = [
    { ref: PAIR_FTN_REF, txt: PAIR_FTN_TXT, story: 'footnotes', size: fib.ccp.ftn, label: (i) => `[${i}]` },
    { ref: PAIR_END_REF, txt: PAIR_END_TXT, story: 'endnotes', size: fib.ccp.edn, label: (i) => `[${roman(i)}]` }
  ];
  for (const kind of kinds) {
    if (!(kind.size > 1)) continue;
    const refs = cpList(table, fib.pair(kind.ref), undefined, fib.ccp.text);
    const starts = refs ? cpList(table, fib.pair(kind.txt), refs.length, kind.size) : null;
    if (!starts) continue;
    refs.forEach((cp, i) => refsAt.set(cp, kind.label(i + 1)));
    out[kind.story] = storyLabels(starts, kind.label);
  }
  if (refsAt.size) out.main = refLabels(refsAt);
  return out;
}

function readPieces(table, fib, wordLength, plain, holes = []) {
  if (!table || !fib.lcbClx || fib.fcClx >= table.length) return null;
  const end = Math.min(table.length, fib.fcClx + fib.lcbClx);
  if (holes.some(([a, b]) => a < end && b > fib.fcClx)) return null;
  let at = fib.fcClx;
  while (at < end) {
    const kind = table[at];
    if (kind === 1) {
      at += 3 + u16(table, at + 1);
      continue;
    }
    if (kind !== 2) return null;
    const lcb = u32(table, at + 1);
    const from = at + 5;
    const to = Math.min(end, from + lcb);
    const n = Math.floor((to - from - 4) / 12);
    if (n < 1 || n > MAX_PIECES) return null;
    const pieces = [];
    return piecesAt(table, from, n, wordLength, plain, fib.charset, false, fib.fareast);
  }
  return null;
}

function piecesAt(table, from, n, wordLength, plain, charset, strict, fareast) {
  const pieces = [];
  let previous = u32(table, from);
  if (previous !== 0) return null;
  for (let i = 0; i < n; i++) {
    const next = u32(table, from + (i + 1) * 4);
    if (next < previous) return null;
    const pcd = from + (n + 1) * 4 + i * 8;
    const fc = u32(table, pcd + 2);
    const base = fc & 0x3fffffff;
    if (plain) pieces.push({ cp: previous, length: next - previous, offset: base, narrow: !fareast, fareast: Boolean(fareast), charset });
    else {
      const narrow = (fc & 0x40000000) !== 0;
      pieces.push({ cp: previous, length: next - previous, offset: narrow ? Math.floor(base / 2) : base, narrow });
    }
    previous = next;
  }
  if (!pieces.some((p) => p.length > 0 && p.offset < wordLength)) return null;
  if (strict && pieces.some((p) => p.length > 0 && p.offset + p.length * (p.narrow ? 1 : 2) > wordLength + 1)) return null;
  return pieces;
}

const BLOCKS = [[0x370, 0x3ff], [0x400, 0x52f], [0x590, 0x6ff], [0xe00, 0xe7f], [0x3040, 0x30ff], [0x4e00, 0x9fff], [0xac00, 0xd7af]];

function plausible(text) {
  if (text.length < 3) return false;
  let ascii = 0;
  const counts = new Array(BLOCKS.length).fill(0);
  let rest = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0x20 && c < 0x7f) || c === 9) {
      ascii++;
      continue;
    }
    const at = BLOCKS.findIndex(([a, b]) => c >= a && c <= b);
    if (at === -1) rest++;
    else counts[at]++;
  }
  if (ascii >= text.length * 0.8) return true;
  const other = text.length - ascii;
  return other >= 3 && Math.max(...counts) >= other * 0.7 && rest <= other * 0.3;
}

function findClx(tables, wordLength) {
  for (const table of tables) {
    if (!table) continue;
    for (let at = table.indexOf(2); at !== -1 && at + 5 <= table.length; at = table.indexOf(2, at + 1)) {
      const lcb = u32(table, at + 1);
      const n = (lcb - 4) / 12;
      if (!Number.isInteger(n) || n < 1 || n > MAX_PIECES || at + 5 + lcb > table.length) continue;
      const pieces = piecesAt(table, at + 5, n, wordLength, false, undefined, true);
      if (pieces) return pieces;
    }
  }
  return null;
}

const HALF_ZEROED = /[0-9A-Za-z<=>@[\\^`{|}~\u0080-\u009f\u00a1-\u00aa\u00ac-\u00af\u00b1-\u00b6\u00b8-\u00ba\u00bc-\u00ff]/;

function halfZeroed(word, at) {
  if (!word || at < 3) return false;
  const lo = word[at - 1];
  let i = at - 2;
  while (i >= 1 && word[i] === 0 && word[i - 1] === 0x20) i -= 2;
  const before = word[i];
  if (before >= 0x30) return lo > 0x20;
  return before >= 0x03 && HALF_ZEROED.test(String.fromCharCode(lo));
}

function lostRanges(from, count, width, holes, limit, zeros = [], word = null) {
  const stop = Math.min(count, Math.floor(Math.max(0, limit - from) / width));
  const found = [];
  for (const [a, b] of holes) {
    if (b <= from || a >= from + stop * width) continue;
    const first = Math.max(0, Math.floor((a - from) / width));
    const last = Math.min(stop, Math.ceil((b - from) / width));
    if (last > first) found.push([first, last]);
  }
  const end = from + stop * width;
  for (const [a, b] of zeros) {
    if (b <= from || a >= end) continue;
    if (a > from && a > end - width && !halfZeroed(word, a)) continue;
    const first = Math.max(0, Math.floor((a - from) / width));
    const last = b >= end ? stop : Math.ceil((b - from) / width);
    if (last > first) found.push([first, last]);
  }
  found.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of found) {
    const top = out[out.length - 1];
    if (top && r[0] <= top[1]) top[1] = Math.max(top[1], r[1]);
    else out.push([r[0], r[1], 'hole']);
  }
  for (const r of out) r[2] = 'hole';
  if (stop < count) out.push([stop, count, 'end']);
  return out;
}

function farEastText(chunk, charset) {
  const double = decoderFor(charset);
  let out = '';
  for (let i = 0; i + 1 < chunk.length; i += 2) {
    const lo = chunk[i];
    const hi = chunk[i + 1];
    let one;
    if (hi === 0 && lo < 0x80) one = String.fromCharCode(lo);
    else if (hi === 0x10) one = NARROW.decode(Uint8Array.of(lo));
    else one = double.decode(hi === 0 ? Uint8Array.of(lo) : Uint8Array.of(hi, lo));
    out += one.length === 1 ? one : '\ufffd';
  }
  return out;
}

function pieceSegments(word, holes, piece, zeros) {
  const width = piece.narrow ? 1 : 2;
  const segments = [];
  const decode = (a, b) => {
    const chunk = word.subarray(piece.offset + a * width, piece.offset + b * width);
    if (piece.fareast) return farEastText(chunk, piece.charset);
    return piece.narrow ? (piece.charset ? decoderFor(piece.charset) : NARROW).decode(chunk) : WIDE.decode(chunk);
  };
  let cursor = 0;
  for (const [a, b, kind] of lostRanges(piece.offset, piece.length, width, holes, word.length, zeros, word)) {
    if (a > cursor) segments.push({ text: decode(cursor, a), length: a - cursor });
    segments.push({ text: null, kind, length: b - a });
    cursor = b;
  }
  if (cursor < piece.length) segments.push({ text: decode(cursor, piece.length), length: piece.length - cursor });
  return segments;
}

function assemble(word, holes, pieces, zeros = []) {
  const out = [];
  for (const piece of pieces) {
    if (piece.length === 0) continue;
    for (const segment of pieceSegments(word, holes, piece, zeros)) out.push(segment);
  }
  return out;
}

function takeRange(segments, from, to) {
  const out = [];
  let at = 0;
  for (const segment of segments) {
    const start = at;
    const end = at + segment.length;
    at = end;
    if (end <= from) continue;
    if (start >= to) break;
    const a = Math.max(from, start) - start;
    const b = Math.min(to, end) - start;
    out.push(segment.text === null ? { lost: b - a, kind: segment.kind } : segment.text.slice(a, b));
  }
  return out;
}

const SPECIAL = new Map([
  [0xf0b7, '•'],
  [0xf0a7, '▪'],
  [0xf0d8, '➢'],
  [0xf0fc, '✓']
]);

function render(items, showCodes = false, marks = null) {
  const paragraphs = [];
  const state = { lost: 0, short: false, fieldCodes: 0, objects: 0 };
  let current = '';
  let cell = false;
  const fields = [];
  let holeAt = null;
  let at = 0;
  const visible = () => showCodes || fields.length === 0 || fields.every((f) => f === 'result');
  const push = () => {
    paragraphs.push(current);
    current = '';
  };
  for (const item of items) {
    if (typeof item === 'object') {
      if (current !== '') push();
      if (item.kind === 'hole') {
        state.lost += item.lost;
        at += item.lost;
        holeAt = { paragraph: paragraphs.length, at: 0 };
      } else state.short = true;
      continue;
    }
    for (let i = 0; i < item.length; i++) {
      const code = item.charCodeAt(i);
      if (code === 0x13) {
        fields.push('code');
        continue;
      }
      if (code === 0x14) {
        if (fields.length) fields[fields.length - 1] = 'result';
        else {
          if (holeAt && holeAt.paragraph === paragraphs.length && holeAt.at <= current.length) {
            state.fieldCodes += current.length - holeAt.at;
            current = current.slice(0, holeAt.at);
          }
          fields.push('result');
        }
        continue;
      }
      if (code === 0x15) {
        fields.pop();
        continue;
      }
      if (!visible()) {
        state.fieldCodes++;
        continue;
      }
      const label = code === 0x02 && marks ? marks(at + i) : null;
      if (code === 0x0d) {
        push();
        cell = false;
      } else if (code === 0x07) {
        if (!(cell && current === '')) push();
        cell = true;
      } else if (code === 0x0c) {
        if (current !== '') push();
        cell = false;
      } else if (code === 0x0b) {
        current += '\n';
        cell = false;
      } else if (code === 0x09) {
        current += '\t';
        cell = false;
      } else if (code === 0x1e) {
        current += '‑';
        cell = false;
      } else if (label) {
        current += label;
        cell = false;
      } else if (code < 0x20) {
        if (code === 0x01 || code === 0x08) state.objects++;
      } else if (SPECIAL.has(code)) {
        current += SPECIAL.get(code);
        cell = false;
      } else if (code === 0xfffe || code === 0xffff) {
        continue;
      } else if (code >= 0xd800 && code <= 0xdfff) {
        const paired = code <= 0xdbff && i + 1 < item.length && (item.charCodeAt(i + 1) & 0xfc00) === 0xdc00;
        if (paired) {
          current += item[i] + item[i + 1];
          cell = false;
          i++;
        }
      } else {
        current += item[i];
        cell = false;
      }
    }
    at += item.length;
  }
  if (current !== '') push();
  while (paragraphs.length && paragraphs[paragraphs.length - 1] === '') paragraphs.pop();
  return { paragraphs, ...state };
}

function printableNarrow(b) {
  return (b >= 0x20 && b < 0x7f) || b === 0x09 || b === 0x0d || b === 0x0b || b === 0x0c || (b >= 0xa0 && b <= 0xff) || b === 0x91 || b === 0x92 || b === 0x93 || b === 0x94 || b === 0x96 || b === 0x97 || b === 0x85 || b === 0x95;
}

const LEADERS = /([_.=*\-])\1{2,}/g;

function looksLikeText(text) {
  let letters = 0;
  let spaces = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c >= 0xc0) letters++;
    else if (c === 0x20) spaces++;
  }
  if (letters >= text.length * 0.5 && spaces >= text.length * 0.04) return true;
  let leaders = 0;
  for (const m of text.matchAll(LEADERS)) leaders += m[0].length;
  return leaders > 0 && letters >= 12 && letters >= (text.length - leaders - spaces) * 0.5 && spaces >= text.length * 0.04;
}

const be32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const named = (bytes, at, name) => [...name].every((c, i) => bytes[at + i] === c.charCodeAt(0));

function jpegEnd(bytes, from) {
  let at = from + 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] >= 0xc0) {
    const marker = bytes[at + 1];
    at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    if (marker !== 0xda) continue;
    while (at + 1 < bytes.length && (bytes[at] !== 0xff || bytes[at + 1] !== 0xd9)) at++;
    return at + 2;
  }
  return at;
}

function pngEnd(bytes, from) {
  let at = from + 8;
  while (at + 12 <= bytes.length && be32(bytes, at) <= bytes.length - at - 12) {
    const last = named(bytes, at + 4, 'IEND');
    at += 12 + be32(bytes, at);
    if (last) break;
  }
  return at;
}

function blankPictures(bytes) {
  for (let at = 0; at + 40 <= bytes.length; at++) {
    let end = at;
    if (bytes[at] === 0xff && bytes[at + 1] === 0xd8 && bytes[at + 2] === 0xff) end = jpegEnd(bytes, at);
    else if (bytes[at] === 0x89 && named(bytes, at + 1, 'PNG\r\n')) end = pngEnd(bytes, at);
    else if (bytes[at + 36] === 0x61 && named(bytes, at + 36, 'acsp') && be32(bytes, at) >= 128 && be32(bytes, at) <= bytes.length - at) end = at + be32(bytes, at);
    if (end === at) continue;
    bytes.fill(0, at, Math.min(end, bytes.length));
    at = Math.min(end, bytes.length) - 1;
  }
}

function scanRuns(word, holes, narrowDecoder = NARROW, limit = MAX_SCAN_CHARS) {
  const masked = new Uint8Array(word);
  for (const [a, b] of holes) masked.fill(0, a, Math.min(b, masked.length));
  blankPictures(masked);
  const runs = [];
  let from = -1;
  let taken = 0;
  for (let i = 0; i <= masked.length && taken < limit; i++) {
    const ok = i < masked.length && printableNarrow(masked[i]) && (from < 0 || taken + (i - from) < limit);
    if (ok && from < 0) from = i;
    if (!ok && from >= 0) {
      if (i - from >= MIN_RUN) {
        runs.push(narrowDecoder.decode(masked.subarray(from, i)));
        taken += i - from;
      }
      from = -1;
    }
  }
  from = -1;
  taken = 0;
  const wide = [];
  for (let i = 0; i + 1 <= masked.length && taken < limit; i += 2) {
    const ok = i + 1 < masked.length && masked[i + 1] === 0 && printableNarrow(masked[i]) && (from < 0 || taken + (i - from) / 2 < limit);
    if (ok && from < 0) from = i;
    if (!ok && from >= 0) {
      if ((i - from) / 2 >= MIN_RUN) {
        wide.push(WIDE.decode(masked.subarray(from, i)));
        taken += (i - from) / 2;
      }
      from = -1;
    }
  }
  const pick = (list) => list.filter((t) => looksLikeText(t) && wordy(t) && !foreign(t));
  const a = pick(runs);
  const b = pick(wide);
  const size = (list) => list.reduce((n, s) => n + s.length, 0);
  return size(b) > size(a) ? b : a;
}

function fixedRange(word, holes, fib) {
  const from = fib.fcMin;
  const to = Math.min(fib.fcMac, word.length);
  if (!fib.valid || from < 0x40 || from >= to || to - from < MIN_RUN) return null;
  const sample = word.subarray(from, Math.min(to, from + 4096));
  let zeros = 0;
  for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeros++;
  const wide = zeros > sample.length / 2 * 0.6;
  const count = wide ? Math.floor((to - from) / 2) : to - from;
  const piece = { cp: 0, length: count, offset: from, narrow: !wide };
  return { pieces: [piece], total: count };
}

function otherText(ccp) {
  return { footnotes: ccp.ftn, headers: ccp.hdd, comments: ccp.atn, endnotes: ccp.edn, textboxes: ccp.txbx, headerTextboxes: ccp.hdrTxbx };
}

function stories(ccp, total) {
  const footnotes = ccp.text;
  const comments = footnotes + ccp.ftn + ccp.hdd + ccp.mcr;
  const endnotes = comments + ccp.atn;
  const textboxes = endnotes + ccp.edn;
  const list = [
    { name: 'footnotes', from: footnotes, to: footnotes + ccp.ftn },
    { name: 'endnotes', from: endnotes, to: endnotes + ccp.edn },
    { name: 'textboxes', from: textboxes, to: textboxes + ccp.txbx }
  ];
  return list.map((s) => ({ ...s, to: Math.min(s.to, total) })).filter((s) => s.to - s.from > 1 && s.from < total);
}

function lateStories(ccp, total) {
  const headers = ccp.text + ccp.ftn;
  const comments = headers + ccp.hdd + ccp.mcr;
  const headerTextboxes = comments + ccp.atn + ccp.edn + ccp.txbx;
  const list = [
    { name: 'headers', from: headers, to: headers + ccp.hdd },
    { name: 'comments', from: comments, to: comments + ccp.atn },
    { name: 'headerTextboxes', from: headerTextboxes, to: headerTextboxes + ccp.hdrTxbx }
  ];
  return list.map((s) => ({ ...s, to: Math.min(s.to, total) })).filter((s) => s.to - s.from > 1 && s.from < total);
}

function emptyResult(status, findings = [], extra = {}) {
  return { status, paragraphs: [], findings, stats: { mode: null, chars: 0, paragraphs: 0, lost: 0, fieldCodes: 0, objects: 0, pieces: 0, nFib: 0, other: null, ...extra } };
}

export function readDoc(streams, options = {}) {
  const findings = [];
  const wordStream = streams && streams.word;
  if (!wordStream || !wordStream.bytes || wordStream.bytes.length === 0) return emptyResult('unreadable');
  const word = wordStream.bytes;
  const holes = mergeHoles(sortedHoles(wordStream.holes).concat(options.rebuilt ? noisySectors(word) : []));
  const zeros = zeroRuns(word);
  const fib = parseFib(word, holes, zeros);
  if (!fib) return emptyResult('unreadable');
  if (fib.encrypted && (fib.word97 || fib.valid)) return emptyResult('encrypted', [], { nFib: fib.nFib });
  let pieces = null;
  let pieceTable = null;
  let segments = null;
  let mode = null;
  let main = fib.ccp.text;
  const extra = [];
  const late = [];
  let short = false;
  let scanGuessed = false;
  let notes = null;

  if (fib.word97) {
    const names = [fib.table, fib.table === '1Table' ? '0Table' : '1Table'];
    for (const name of names) {
      const table = streams[name] && streams[name].bytes;
      pieces = readPieces(table, fib, word.length, undefined, (streams[name] && streams[name].holes) || []);
      if (pieces && pieces.some((piece) => piece.offset < FIB_END)) pieces = null;
      if (pieces) {
        pieceTable = table;
        if (name !== fib.table) findings.push({ code: 'DOC_TABLE_OTHER', data: { used: name, wanted: fib.table } });
        break;
      }
    }
    if (pieces) mode = 'pieces';
  } else if (fib.valid) {
    if (fib.complex) pieces = readPieces(word, fib, word.length, (fib.flags & 0x1000) === 0, holes);
    if (pieces) mode = 'pieces';
    else if (fib.fcMin >= 0x40 && fib.ccp.text > 0) {
      pieces = [{ cp: 0, length: fib.ccp.text, offset: fib.fcMin, narrow: !fib.fareast, fareast: Boolean(fib.fareast), charset: fib.charset }];
      mode = 'word6';
      if (fib.complex) findings.push({ code: 'DOC_TEXT_SCANNED', data: { mode: 'fixed' } });
    }
  }

  if (!pieces && !fib.word97 && !fib.valid) {
    const found = findClx([streams['1Table'] && streams['1Table'].bytes, streams['0Table'] && streams['0Table'].bytes], word.length);
    if (found) {
      pieces = found;
      mode = 'table';
      main = 0;
      findings.push({ code: 'DOC_TEXT_SCANNED', data: { mode } });
    }
  }
  if (pieces) segments = assemble(word, holes, pieces, zeros);
  let items;
  if (segments) {
    const total = segments.reduce((n, s) => n + s.length, 0);
    if (main === 0 || main > total) {
      if (main > total) short = true;
      main = total;
    }
    items = takeRange(segments, 0, main);
    if (mode === 'pieces' && fib.word97) notes = noteMarks(pieceTable, fib);
    if (mode === 'pieces') for (const story of stories(fib.ccp, total)) extra.push({ name: story.name, items: takeRange(segments, story.from, story.to), marks: notes ? notes[story.name] || null : null });
    if (mode === 'pieces') for (const story of lateStories(fib.ccp, total)) late.push({ name: story.name, items: takeRange(segments, story.from, story.to) });
  } else {
    let scanned = null;
    const fixed = fib.word97 ? fixedRange(word, holes, fib) : null;
    if (fixed && !fib.complex) {
      const text = assemble(word, holes, fixed.pieces);
      scanned = takeRange(text, 0, fib.ccp.text > 0 && fib.ccp.text < fixed.total ? fib.ccp.text : fixed.total);
      mode = 'fixed';
    }
    if (!scanned || scanned.every((x) => typeof x === 'object' || x.trim() === '')) {
      const narrowFor = !fib.word97 && fib.charset && !DOUBLE_BYTE.has(fib.charset) ? decoderFor(fib.charset) : NARROW;
      const runs = scanRuns(word, holes, narrowFor, options.scanLimit);
      scanned = runs.length ? runs.map((r) => r + '\r') : [];
      mode = 'scan';
      if (fib.charsetGuessed && runs.some((r) => /[\u0080-\uffff]/.test(r))) scanGuessed = true;
    }
    findings.push({ code: 'DOC_TEXT_SCANNED', data: { mode } });
    items = scanned;
  }

  if (options.everything && segments) {
    const total = segments.reduce((n, segment) => n + segment.length, 0);
    return { status: 'ok', paragraphs: render(takeRange(segments, 0, total), options.codes !== false).paragraphs, findings: [], stats: { mode } };
  }
  let rendered = render(items, false, notes && notes.main ? notes.main() : null);
  if (mode === 'fixed' || mode === 'scan') {
    const kept = rendered.paragraphs.filter((p) => !foreign(p));
    rendered.lost += rendered.paragraphs.reduce((n, p) => n + p.length, 0) - kept.reduce((n, p) => n + p.length, 0);
    rendered.paragraphs = kept;
  }
  if (mode === 'table') {
    const kept = rendered.paragraphs.filter((p) => plausible(p) && !foreign(p));
    const runs = kept.some((p) => p.trim() !== '') ? [] : scanRuns(word, holes, NARROW, options.scanLimit);
    if (runs.length) {
      mode = 'scan';
      for (const f of findings) if (f.code === 'DOC_TEXT_SCANNED') f.data = { mode };
      rendered = render(runs.map((r) => r + '\r'));
    } else {
      rendered.lost += rendered.paragraphs.reduce((n, p) => n + p.length, 0) - kept.reduce((n, p) => n + p.length, 0);
      rendered.paragraphs = kept;
    }
  }
  const carried = {};
  const chooseStories = () => {
    if (rendered.paragraphs.some((p) => p.trim() !== '')) return extra;
    if (extra.some((story) => render(story.items).paragraphs.some((p) => p.trim() !== ''))) return extra;
    return extra.concat(late);
  };
  for (const story of chooseStories()) {
    const part = render(story.items, false, story.marks ? story.marks() : null);
    if (late.includes(story)) part.paragraphs = part.paragraphs.filter((p) => p.trim() !== '');
    if (!part.paragraphs.length) continue;
    carried[story.name] = part.paragraphs.reduce((n, p) => n + p.length, 0);
    rendered.paragraphs.push('', ...part.paragraphs);
    rendered.lost += part.lost;
    rendered.short = rendered.short || part.short;
    rendered.fieldCodes += part.fieldCodes;
    rendered.objects += part.objects;
  }
  if (fib.charsetGuessed && (scanGuessed || (pieces && pieces.some((p) => (p.narrow || p.fareast) && p.charset && highShare(word, p.offset, p.offset + p.length * (p.fareast ? 2 : 1)) > 0)))) findings.push({ code: 'DOC_CODEPAGE_GUESSED', data: {} });
  if (rendered.lost > 0) findings.push({ code: 'DOC_TEXT_LOST', data: { chars: rendered.lost } });
  if (rendered.short || short) findings.push({ code: 'DOC_TEXT_SHORT', data: {} });
  const chars = rendered.paragraphs.reduce((n, p) => n + p.length, 0);
  return {
    status: rendered.paragraphs.some((p) => p.trim() !== '') ? 'ok' : 'empty',
    paragraphs: rendered.paragraphs,
    findings,
    stats: {
      mode,
      chars,
      paragraphs: rendered.paragraphs.length,
      lost: rendered.lost,
      fieldCodes: rendered.fieldCodes,
      objects: rendered.objects,
      pieces: pieces ? pieces.length : 0,
      nFib: fib.nFib,
      carried,
      other: otherText(fib.ccp)
    }
  };
}
