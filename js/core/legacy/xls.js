const BOF = 0x0809;
const EOF = 0x000a;
const CONTINUE = 0x003c;
const FILEPASS = 0x002f;
const CODEPAGE = 0x0042;
const DATEMODE = 0x0022;
const BOUNDSHEET = 0x0085;
const SST = 0x00fc;
const FORMAT = 0x041e;
const FORMAT5 = 0x001e;
const XF = 0x00e0;
const LABELSST = 0x00fd;
const LABEL = 0x0204;
const NUMBER = 0x0203;
const RK = 0x027e;
const MULRK = 0x00bd;
const BOOLERR = 0x0205;
const FORMULA = 0x0006;
const FORMULA3 = 0x0206;
const FORMULA4 = 0x0406;
const STRING = 0x0207;
const BLANK = 0x0201;
const SHRFMLA = 0x04bc;
const ARRAY = 0x0221;
const TABLE = 0x0236;

export const XLS_CODES = [
  'XLS_NO_BOF',
  'XLS_ENCRYPTED',
  'XLS_VERSION',
  'XLS_SHEETS_LOST',
  'XLS_SHEET_MOVED',
  'XLS_SHEET_LOST',
  'XLS_SHEET_CUT',
  'XLS_SHEET_UNSURE',
  'XLS_SHEET_NAME_FIXED',
  'XLS_RECORD_IN_HOLE',
  'XLS_RECORD_BAD',
  'XLS_TRUNCATED',
  'XLS_STRINGS_SHORT',
  'XLS_STRING_MISSING',
  'XLS_CELL_BAD',
  'XLS_CHARS_REMOVED',
  'XLS_DATES_UNSURE',
  'XLS_READ_FAILED'
];

const MAX_TYPE = 0x1200;
const MIN_ZERO_RUN = 256;
const VALUE_TYPES = new Set([LABELSST, NUMBER, RK, MULRK, BOOLERR, LABEL, FORMULA, FORMULA3, FORMULA4, STRING]);
const MAX_COL = 255;
const MAX_SHEET_NAME = 31;
const CELL_LENGTH = new Map([[LABELSST, 10], [NUMBER, 14], [RK, 10], [BOOLERR, 8], [BLANK, 6]]);
const BUILT_IN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const ERRORS = new Map([[0x00, '#NULL!'], [0x07, '#DIV/0!'], [0x0f, '#VALUE!'], [0x17, '#REF!'], [0x1d, '#NAME?'], [0x24, '#NUM!'], [0x2a, '#N/A']]);
const CODEPAGES = new Map([[932, 'shift_jis'], [936, 'gbk'], [949, 'euc-kr'], [950, 'big5'], [10000, 'macintosh'], [65001, 'utf-8'], [1200, 'utf-16le']]);
const UNSAFE = /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd]/;
const INVALID_SHEET_CHARS = /[:\\\/?*\[\]\u0000-\u001f]/g;

function decoderFor(codepage) {
  let label = CODEPAGES.get(codepage);
  if (!label && codepage >= 1250 && codepage <= 1258) label = `windows-${codepage}`;
  try {
    return new TextDecoder(label || 'windows-1252');
  } catch {
    return new TextDecoder('windows-1252');
  }
}

function letters(col) {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function latin1(bytes, from, to) {
  let out = '';
  for (let i = from; i < to; i += 8192) out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(to, i + 8192)));
  return out;
}

function utf16(bytes, from, to) {
  let out = '';
  for (let i = from; i + 1 < to; i += 2) out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
  return out;
}

function decodeRk(rk) {
  let value;
  if (rk & 2) {
    value = rk >> 2;
  } else {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    value = view.getFloat64(0, true);
  }
  return rk & 1 ? value / 100 : value;
}

function isDateFormat(text) {
  const bare = text.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').replace(/_./g, '').replace(/\*./g, '');
  if (/^\s*general\s*$/i.test(bare)) return false;
  return /[dmyhs]/i.test(bare.replace(/e[+-]/gi, '').replace(/general/gi, ''));
}

function zeroRuns(bytes) {
  const runs = [];
  let from = -1;
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] === 0) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      if (i - from >= MIN_ZERO_RUN) runs.push([from, i]);
      from = -1;
    }
  }
  return runs;
}

class Stream {
  constructor(bytes, holes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.length = bytes.length;
    this.holes = (holes || []).map((h) => (Array.isArray(h) ? [h[0], h[1]] : [h.from, h.to])).sort((a, b) => a[0] - b[0]);
    this.zeros = zeroRuns(bytes);
    this.findings = [];
    this.quiet = false;
    this.drifted = false;
    this.seen = new Set();
    this.stats = { sheets: 0, cells: 0, strings: 0, skipped: 0, resyncs: 0, dateCells: 0 };
  }

  note(code, extra) {
    if (this.quiet) return;
    const key = `${code}|${extra && extra.sheet !== undefined ? extra.sheet : ''}`;
    if (this.seen.has(key) && code !== 'XLS_SHEET_NAME_FIXED') return;
    this.seen.add(key);
    this.findings.push({ code, ...(extra || {}) });
  }

  u8(at) {
    return this.bytes[at];
  }

  u16(at) {
    return this.view.getUint16(at, true);
  }

  u32(at) {
    return this.view.getUint32(at, true);
  }

  holeAt(pos) {
    for (const hole of this.holes) {
      if (hole[0] > pos) return null;
      if (pos < hole[1]) return hole;
    }
    return null;
  }

  zeroAt(pos) {
    for (const run of this.zeros) {
      if (run[0] > pos) return null;
      if (pos < run[1]) return run;
    }
    return null;
  }

  zeroCut(from, to) {
    for (const run of this.zeros) {
      if (run[0] >= to) return -1;
      if (run[1] > from) return Math.max(run[0], from);
    }
    return -1;
  }

  touchesZeros(from, to) {
    if (from >= to) return false;
    for (const run of this.zeros) {
      if (run[0] >= to) return false;
      if (run[1] > from) return true;
    }
    return false;
  }

  touchesHole(from, to) {
    for (const hole of this.holes) {
      if (hole[0] >= to) return false;
      if (hole[1] > from) return true;
    }
    return false;
  }

  plausibleHeader(at) {
    if (at + 4 > this.length) return false;
    const type = this.u16(at);
    return type !== 0 && type <= MAX_TYPE && at + 4 + this.u16(at + 2) <= this.length;
  }

  looksLikeRecord(at) {
    if (at + 4 > this.length) return false;
    const type = this.u16(at);
    const len = this.u16(at + 2);
    if (at + 4 + len > this.length) return false;
    let ok = false;
    if (CELL_LENGTH.get(type) === len) ok = this.u16(at + 6) <= MAX_COL;
    else if (type === MULRK) ok = len >= 12 && (len - 6) % 6 === 0 && this.u16(at + 6) <= MAX_COL;
    else if (type === BOF) ok = len >= 8 && len <= 16 && (this.u16(at + 4) === 0x0600 || this.u16(at + 4) === 0x0500);
    else if (type === XF) ok = len === 20 || len === 16;
    else if (type === DATEMODE) ok = len === 2 && this.u16(at + 4) <= 1;
    else if (type === BOUNDSHEET) ok = len >= 8 && len <= 80 && this.u8(at + 8) <= 2 && this.u8(at + 9) <= 6 && this.u32(at + 4) < this.length;
    if (!ok) return false;
    let next = at + 4 + len;
    for (let i = 0; i < 6; i++) {
      if (next === this.length) return true;
      if (!this.plausibleHeader(next)) return false;
      next += 4 + this.u16(next + 2);
    }
    return true;
  }

  followsOk(from) {
    let at = from;
    let spent = false;
    for (let i = 0; i < 3; i++) {
      if (at === this.length) return true;
      if (at + 4 > this.length) return false;
      const type = this.u16(at);
      const len = this.u16(at + 2);
      if (type === 0 && len === 0) {
        at += 4;
        continue;
      }
      if (type !== 0 && type <= MAX_TYPE) {
        if (at + 4 + len > this.length) return len <= 8224;
        at += 4 + len;
        continue;
      }
      if (spent) return false;
      spent = true;
      at += 4 + len;
    }
    return true;
  }

  chainFrom(from) {
    let at = from;
    for (let i = 0; i < 3; i++) {
      if (at === this.length) return true;
      if (at + 4 > this.length) return false;
      if (this.u16(at) === 0 && this.u16(at + 2) === 0) {
        at += 4;
        continue;
      }
      if (!this.plausibleHeader(at)) return false;
      at += 4 + this.u16(at + 2);
    }
    return true;
  }

  resync(from) {
    if (!this.quiet) this.stats.resyncs++;
    for (let at = from; at + 4 <= this.length; at++) if (this.looksLikeRecord(at)) return at;
    return this.length;
  }

  next(pos) {
    let at = pos;
    for (;;) {
      if (at >= this.length) return null;
      if (at + 4 > this.length) {
        this.note('XLS_TRUNCATED');
        return null;
      }
      const hole = this.holeAt(at);
      if (hole) {
        this.note('XLS_RECORD_IN_HOLE');
        at = this.resync(hole[1]);
        continue;
      }
      const zero = this.zeroAt(at);
      if (zero) {
        if (zero[1] >= this.length) return null;
        this.note('XLS_RECORD_IN_HOLE');
        at = this.resync(zero[1]);
        continue;
      }
      const type = this.u16(at);
      const len = this.u16(at + 2);
      if (type === 0 || type > MAX_TYPE) {
        this.note('XLS_RECORD_BAD');
        if (!this.quiet) this.drifted = true;
        const end = at + 4 + len;
        at = this.chainFrom(end) ? end : this.resync(at + 1);
        continue;
      }
      if (at + 4 + len > this.length) {
        this.note('XLS_TRUNCATED');
        return { type, start: at, body: at + 4, len: this.length - at - 4, end: this.length, cut: true };
      }
      if (VALUE_TYPES.has(type) && !this.followsOk(at + 4 + len)) {
        this.note('XLS_RECORD_BAD');
        if (!this.quiet) this.drifted = true;
        at = this.resync(at + 1);
        continue;
      }
      if (this.touchesHole(at + 4, at + 4 + len) || (VALUE_TYPES.has(type) && this.touchesZeros(at + 4, at + 4 + len))) {
        this.note('XLS_RECORD_IN_HOLE');
        if (!this.quiet) this.stats.skipped++;
        at += 4 + len;
        continue;
      }
      return { type, start: at, body: at + 4, len, end: at + 4 + len, cut: false };
    }
  }
}

class Segments {
  constructor(parts) {
    this.parts = parts;
    this.index = 0;
    this.at = 0;
  }

  left() {
    let total = this.parts[this.index] ? this.parts[this.index].length - this.at : 0;
    for (let i = this.index + 1; i < this.parts.length; i++) total += this.parts[i].length;
    return total;
  }

  step() {
    while (this.index < this.parts.length && this.at >= this.parts[this.index].length) {
      this.index++;
      this.at = 0;
    }
    return this.index < this.parts.length;
  }

  byte() {
    if (!this.step()) throw new RangeError('end');
    return this.parts[this.index][this.at++];
  }

  u16() {
    return this.byte() | (this.byte() << 8);
  }

  u32() {
    return (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0;
  }

  skip(count) {
    let remaining = count;
    while (remaining > 0) {
      if (!this.step()) throw new RangeError('end');
      const take = Math.min(remaining, this.parts[this.index].length - this.at);
      this.at += take;
      remaining -= take;
    }
  }

  chars(count, wide) {
    let out = '';
    let remaining = count;
    let width = wide;
    while (remaining > 0) {
      let part = this.parts[this.index];
      if (!part) throw new RangeError('end');
      if (this.at >= part.length) {
        this.index++;
        this.at = 0;
        part = this.parts[this.index];
        if (!part) throw new RangeError('end');
        if (part.length > 0) width = (part[this.at++] & 1) === 1;
        continue;
      }
      const size = width ? 2 : 1;
      const fit = Math.min(remaining, Math.floor((part.length - this.at) / size));
      if (fit === 0) {
        this.at = part.length;
        continue;
      }
      out += width ? utf16(part, this.at, this.at + fit * 2) : latin1(part, this.at, this.at + fit);
      this.at += fit * size;
      remaining -= fit;
    }
    return out;
  }
}

function readUnicodeString(seg, cchBytes) {
  const cch = cchBytes === 1 ? seg.byte() : seg.u16();
  const flags = seg.byte();
  const wide = (flags & 1) === 1;
  const rich = (flags & 8) !== 0 ? seg.u16() : 0;
  const ext = (flags & 4) !== 0 ? seg.u32() : 0;
  const text = seg.chars(cch, wide);
  return { text, rich, ext };
}

function readSst(st, first, ranges) {
  const parts = [];
  for (const range of [first, ...ranges]) {
    const cut = st.zeroCut(range.body, range.body + range.len);
    parts.push(st.bytes.subarray(range.body, cut < 0 ? range.body + range.len : cut));
    if (cut >= 0) break;
  }
  const seg = new Segments(parts);
  const strings = [];
  try {
    seg.skip(4);
    const unique = seg.u32();
    for (let i = 0; i < unique; i++) {
      const cch = seg.u16();
      const flags = seg.byte();
      const wide = (flags & 1) === 1;
      const runs = (flags & 8) !== 0 ? seg.u16() : 0;
      const ext = (flags & 4) !== 0 ? seg.u32() : 0;
      const text = seg.chars(cch, wide);
      if (runs) seg.skip(runs * 4);
      if (ext) seg.skip(ext);
      strings.push(text);
    }
  } catch {
    st.note('XLS_STRINGS_SHORT');
  }
  return strings;
}

function cleanText(st, text) {
  if (text.indexOf('\u0000') !== -1) return null;
  if (!UNSAFE.test(text)) return text;
  let out = '';
  let removed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13 || (c >= 0x20 && c < 0xd800) || (c >= 0xe000 && c <= 0xfffd)) out += text[i];
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) {
      out += text[i] + text[i + 1];
      i++;
    } else removed = true;
  }
  if (removed) st.note('XLS_CHARS_REMOVED');
  return out;
}

function sheetName(raw, index, used) {
  let name = raw.replace(INVALID_SHEET_CHARS, '_').replace(/^'+|'+$/g, '').trim();
  if (name === '') name = `Sheet${index + 1}`;
  if (name.length > MAX_SHEET_NAME) name = name.slice(0, MAX_SHEET_NAME);
  const base = name;
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${n++})`;
    name = base.slice(0, MAX_SHEET_NAME - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

function readGlobals(st, start) {
  const globals = { version: 0, sheets: [], sst: null, datemode: 0, sawDatemode: false, decoder: decoderFor(1252), formats: new Map(), xf: [], encrypted: false, end: start };
  let record = st.next(start);
  if (!record || record.type !== BOF) return { ...globals, missing: true };
  globals.version = st.u16(record.body);
  let depth = 0;
  let pos = record.start;
  const continues = [];
  let sstHead = null;
  const gaps = [];
  let lastXf = -1;
  for (;;) {
    record = st.next(pos);
    if (!record) break;
    if (record.start !== pos) gaps.push(pos);
    pos = record.end;
    if (record.type === BOF) {
      depth++;
      continue;
    }
    if (record.type === EOF) {
      depth--;
      if (depth <= 0) {
        globals.end = pos;
        break;
      }
      continue;
    }
    if (depth !== 1) continue;
    const body = record.body;
    if (record.type === FILEPASS) {
      globals.encrypted = true;
      return globals;
    }
    if (record.type === CODEPAGE && record.len >= 2) globals.decoder = decoderFor(st.u16(body));
    else if (record.type === DATEMODE && record.len >= 2) {
      globals.datemode = st.u16(body) & 1;
      globals.sawDatemode = true;
    }
    else if (record.type === XF && record.len >= 4) {
      globals.xf.push(st.u16(body + 2));
      lastXf = record.start;
    }
    else if (record.type === FORMAT && record.len >= 5) {
      const ifmt = st.u16(body);
      try {
        const seg = new Segments([st.bytes.subarray(body + 2, body + record.len)]);
        globals.formats.set(ifmt, readUnicodeString(seg, 2).text);
      } catch {
        st.stats.skipped++;
      }
    } else if (record.type === FORMAT5 && record.len >= 3) {
      const ifmt = st.u16(body);
      const size = st.u8(body + 2);
      globals.formats.set(ifmt, latin1(st.bytes, body + 3, Math.min(body + 3 + size, body + record.len)));
    } else if (record.type === BOUNDSHEET && record.len >= 8) {
      const biff8 = globals.version >= 0x0600;
      const cch = st.u8(body + 6);
      let name = '';
      if (biff8 && record.len >= 8) {
        const wide = (st.u8(body + 7) & 1) === 1;
        const from = body + 8;
        name = wide ? utf16(st.bytes, from, Math.min(from + cch * 2, body + record.len)) : latin1(st.bytes, from, Math.min(from + cch, body + record.len));
      } else {
        name = globals.decoder.decode(st.bytes.subarray(body + 7, Math.min(body + 7 + cch, body + record.len)));
      }
      globals.sheets.push({ name, pos: st.u32(body), kind: st.u8(body + 5), hidden: st.u8(body + 4) });
    } else if (record.type === SST) {
      sstHead = record;
      continues.length = 0;
      let follow = st.next(pos);
      while (follow && follow.type === CONTINUE && follow.start === pos) {
        continues.push(follow);
        pos = follow.end;
        follow = st.next(pos);
      }
      globals.sst = readSst(st, sstHead, continues);
      st.stats.strings = globals.sst.length;
      if (follow) pos = follow.start;
      else break;
    }
  }
  globals.xfBroken = gaps.some((gap) => gap < lastXf);
  globals.datesUnsure = !globals.sawDatemode && gaps.length > 0;
  return globals;
}

function scanWorksheets(st, from) {
  const found = [];
  let pos = from;
  for (;;) {
    const record = st.next(pos);
    if (!record) break;
    pos = record.end;
    if (record.type === BOF && record.len >= 4 && st.u16(record.body + 2) === 0x0010) {
      found.push(record.start);
      let depth = 1;
      while (depth > 0) {
        const inner = st.next(pos);
        if (!inner) break;
        pos = inner.end;
        if (inner.type === BOF) depth++;
        else if (inner.type === EOF) depth--;
      }
    }
  }
  return found;
}

function findSheets(st, globals) {
  const listed = globals.sheets.filter((s) => s.kind === 0);
  if (listed.length === 0) {
    st.note('XLS_SHEETS_LOST');
    const starts = scanWorksheets(st, globals.end || 0);
    return { list: starts.map((start) => ({ start, name: '', hidden: 0, headLost: false, tail: true, end: -1 })), bounds: starts };
  }
  const edges = globals.sheets
    .map((sheet) => sheet.pos)
    .filter((at) => at + 4 <= st.length && (st.holeAt(at) || st.zeroAt(at) || (st.u16(at) === BOF && !st.touchesHole(at, at + 12))));
  const withEdges = (found) => [...new Set([...edges, ...found.filter((start) => start >= 0)])];
  const starts = listed.map((sheet) => {
    const at = sheet.pos;
    const ok = at + 12 <= st.length && st.u16(at) === BOF && !st.touchesHole(at, at + 12) && st.u16(at + 6) === 0x0010;
    return ok ? at : -1;
  });
  if (starts.every((start) => start >= 0)) return { list: listed.map((sheet, i) => ({ start: starts[i], name: sheet.name, hidden: sheet.hidden, headLost: false, tail: true, end: -1 })), bounds: withEdges(starts) };
  st.note('XLS_SHEET_MOVED');
  const used = new Set(starts.filter((start) => start >= 0));
  const scanned = scanWorksheets(st, globals.end || 0);
  const spare = scanned.filter((start) => !used.has(start));
  const open = starts.filter((start) => start < 0).length;
  const list = listed.map((sheet, i) => {
    if (starts[i] >= 0) return { start: starts[i], name: sheet.name, hidden: sheet.hidden, headLost: false };
    const at = sheet.pos;
    if (at + 4 <= st.length && st.holeAt(at)) return { start: at, name: sheet.name, hidden: sheet.hidden, headLost: true };
    if (spare.length === open) return { start: spare.shift(), name: sheet.name, hidden: sheet.hidden, headLost: false };
    return { start: -1, name: sheet.name, hidden: sheet.hidden, headLost: false };
  });
  const known = new Set(edges);
  list.forEach((sheet, i) => {
    const at = globals.sheets.indexOf(listed[i]);
    const after = globals.sheets[at + 1];
    sheet.end = after ? after.pos : -1;
    sheet.tail = !after || known.has(after.pos) || (listed[i + 1] === after && list[i + 1].start >= 0);
  });
  return { list, bounds: withEdges([...list.map((sheet) => sheet.start), ...scanned]) };
}

function structureOf(st, start, limit) {
  const ats = [];
  const delta = [];
  st.quiet = true;
  try {
    let pos = start;
    for (;;) {
      const record = st.next(pos);
      if (!record || record.start >= limit) break;
      pos = record.end;
      if (record.type === BOF) {
        ats.push(record.start);
        delta.push(-1);
      } else if (record.type === EOF) {
        ats.push(record.start);
        delta.push(1);
      }
    }
  } finally {
    st.quiet = false;
  }
  const suffix = new Array(ats.length + 1).fill(0);
  for (let i = ats.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + delta[i];
  return { ats, suffix };
}

function depthFrom(structure, at) {
  let low = 0;
  let high = structure.ats.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (structure.ats[mid] < at) low = mid + 1;
    else high = mid;
  }
  return Math.max(1, structure.suffix[low]);
}

function readWorksheet(st, globals, start, index, limit, headLost, tail, end) {
  const cells = new Map();
  const isDate = (ixfe) => {
    const ifmt = globals.xfBroken ? undefined : globals.xf[ixfe];
    if (ifmt === undefined) {
      if (globals.datemode === 1) st.note('XLS_DATES_UNSURE', { sheet: index });
      return false;
    }
    if (BUILT_IN_DATES.has(ifmt)) return true;
    const text = globals.formats.get(ifmt);
    return text !== undefined && isDateFormat(text);
  };
  const put = (row, col, kind, value, extra) => {
    if (col > MAX_COL) {
      st.note('XLS_CELL_BAD', { sheet: index });
      return;
    }
    let line = cells.get(row);
    if (!line) cells.set(row, (line = new Map()));
    line.set(col, { letters: letters(col), row: row + 1, kind, value, ...(extra || {}) });
    st.stats.cells++;
  };
  const number = (row, col, ixfe, value) => {
    if (!Number.isFinite(value) || (value !== 0 && Math.abs(value) < 1e-300)) {
      st.note('XLS_CELL_BAD', { sheet: index });
      return;
    }
    const date = isDate(ixfe);
    let shown = value;
    if (date) {
      st.stats.dateCells++;
      if (globals.datemode === 1) shown = value + 1462;
      if (!globals.sawDatemode) st.note('XLS_DATES_UNSURE', { sheet: index });
    }
    put(row, col, 'n', String(shown), date ? { date: true } : null);
  };
  const text = (row, col, value) => {
    const clean = cleanText(st, value);
    if (clean === null) st.note('XLS_STRING_MISSING', { sheet: index });
    else put(row, col, 'inlineStr', clean);
  };

  let pos = start;
  let depth = headLost ? 1 : 0;
  let pending = null;
  let structure = null;
  st.drifted = false;
  let closed = -1;
  let ended = 'stream';
  for (;;) {
    const record = st.next(pos);
    if (!record) break;
    if (record.start >= limit) {
      ended = 'limit';
      break;
    }
    if (record.start !== pos && depth > 0) {
      if (!tail && st.drifted) {
        st.note('XLS_SHEET_CUT', { sheet: index });
        break;
      }
      if (!structure) structure = structureOf(st, start, limit);
      depth = depthFrom(structure, record.start);
    }
    pos = record.end;
    if (record.type === BOF) {
      depth++;
      continue;
    }
    if (record.type === EOF) {
      depth--;
      if (depth <= 0) {
        ended = 'eof';
        closed = record.end;
        break;
      }
      continue;
    }
    if (depth !== 1 || record.cut) continue;
    const b = record.body;
    const len = record.len;
    const type = record.type;
    if (pending && type !== STRING && type !== SHRFMLA && type !== ARRAY && type !== TABLE) pending = null;
    if (type === LABELSST && len >= 10) {
      const row = st.u16(b);
      const col = st.u16(b + 2);
      const id = st.u32(b + 6);
      if (globals.sst && id < globals.sst.length) text(row, col, globals.sst[id]);
      else st.note('XLS_STRING_MISSING', { sheet: index });
    } else if (type === NUMBER && len >= 14) {
      number(st.u16(b), st.u16(b + 2), st.u16(b + 4), st.view.getFloat64(b + 6, true));
    } else if (type === RK && len >= 10) {
      number(st.u16(b), st.u16(b + 2), st.u16(b + 4), decodeRk(st.u32(b + 6)));
    } else if (type === MULRK && len >= 12) {
      const row = st.u16(b);
      const first = st.u16(b + 2);
      const count = Math.floor((len - 6) / 6);
      for (let i = 0; i < count; i++) number(row, first + i, st.u16(b + 4 + i * 6), decodeRk(st.u32(b + 6 + i * 6)));
    } else if (type === BOOLERR && len >= 8) {
      const row = st.u16(b);
      const col = st.u16(b + 2);
      if (st.u8(b + 7) === 0) put(row, col, 'b', st.u8(b + 6) ? '1' : '0');
      else put(row, col, 'e', ERRORS.get(st.u8(b + 6)) || '#N/A');
    } else if (type === LABEL && len >= 8) {
      const row = st.u16(b);
      const col = st.u16(b + 2);
      try {
        if (globals.version >= 0x0600) {
          const seg = new Segments([st.bytes.subarray(b + 6, b + len)]);
          text(row, col, readUnicodeString(seg, 2).text);
        } else {
          const size = st.u16(b + 6);
          text(row, col, globals.decoder.decode(st.bytes.subarray(b + 8, Math.min(b + 8 + size, b + len))));
        }
      } catch {
        st.stats.skipped++;
      }
    } else if ((type === FORMULA || type === FORMULA3 || type === FORMULA4) && len >= 20) {
      const row = st.u16(b);
      const col = st.u16(b + 2);
      const ixfe = st.u16(b + 4);
      if (st.u16(b + 12) === 0xffff) {
        const kind = st.u8(b + 6);
        if (kind === 0) pending = { row, col };
        else if (kind === 1) put(row, col, 'b', st.u8(b + 8) ? '1' : '0');
        else if (kind === 2) put(row, col, 'e', ERRORS.get(st.u8(b + 8)) || '#N/A');
        else if (kind === 3) text(row, col, '');
      } else {
        number(row, col, ixfe, st.view.getFloat64(b + 6, true));
      }
    } else if (type === STRING && pending) {
      const target = pending;
      pending = null;
      try {
        const parts = [st.bytes.subarray(b, b + len)];
        let follow = st.next(pos);
        while (follow && follow.type === CONTINUE && follow.start === pos) {
          parts.push(st.bytes.subarray(follow.body, follow.body + follow.len));
          pos = follow.end;
          follow = st.next(pos);
        }
        if (globals.version >= 0x0600) text(target.row, target.col, readUnicodeString(new Segments(parts), 2).text);
        else text(target.row, target.col, globals.decoder.decode(st.bytes.subarray(b + 2, b + 2 + st.u16(b))));
      } catch {
        st.stats.skipped++;
      }
    }
  }
  if (ended === 'stream' && depth > 0) st.note('XLS_TRUNCATED');
  if (!tail && ((ended === 'eof' && closed !== end) || ended === 'limit')) {
    let count = 0;
    for (const line of cells.values()) count += line.size;
    st.stats.cells -= count;
    st.note('XLS_SHEET_UNSURE', { sheet: index });
    return new Map();
  }
  return cells;
}

function toRows(cells) {
  const rows = [];
  for (const row of Array.from(cells.keys()).sort((a, c) => a - c)) {
    const line = cells.get(row);
    rows.push({ row: row + 1, cells: Array.from(line.keys()).sort((a, c) => a - c).map((col) => line.get(col)) });
  }
  return rows;
}

export function readXls(input, options = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(0);
  const st = new Stream(bytes, options.holes);
  const empty = () => ({ sheets: [], findings: st.findings, stats: st.stats });
  try {
    if (bytes.length < 12) {
      st.note('XLS_NO_BOF');
      return empty();
    }
    const globals = readGlobals(st, 0);
    if (globals.missing) {
      st.note('XLS_NO_BOF');
      return empty();
    }
    if (globals.encrypted) {
      st.note('XLS_ENCRYPTED');
      return empty();
    }
    if (globals.version !== 0x0600 && globals.version !== 0x0500) {
      st.note('XLS_VERSION', { detail: globals.version.toString(16) });
      return empty();
    }
    if (globals.datesUnsure) st.note('XLS_DATES_UNSURE');
    const { list: found, bounds } = findSheets(st, globals);
    const used = new Set();
    const sheets = [];
    found.forEach((sheet, i) => {
      const name = sheetName(sheet.name, i, used);
      if (sheet.name !== '' && name !== sheet.name) st.note('XLS_SHEET_NAME_FIXED', { sheet: i });
      if (sheet.start < 0) {
        st.note('XLS_SHEET_LOST', { sheet: i, name: sheet.name });
        return;
      }
      let limit = Infinity;
      for (const bound of bounds) if (bound > sheet.start && bound < limit) limit = bound;
      const cells = readWorksheet(st, globals, sheet.start, i, limit, sheet.headLost, sheet.tail, sheet.end);
      sheets.push({ name, rows: toRows(cells), hidden: sheet.hidden !== 0, index: i, at: sheet.start });
      st.stats.sheets++;
    });
    return { sheets, findings: st.findings, stats: st.stats };
  } catch {
    st.note('XLS_READ_FAILED');
    return empty();
  }
}
