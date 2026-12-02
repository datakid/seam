const u16 = (v) => [v & 255, (v >> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const f64 = (v) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, true);
  return Array.from(b);
};

export const T = {
  BOF: 0x0809, EOF: 0x000a, CONTINUE: 0x003c, FILEPASS: 0x002f, CODEPAGE: 0x0042, DATEMODE: 0x0022,
  BOUNDSHEET: 0x0085, SST: 0x00fc, FORMAT: 0x041e, FORMAT5: 0x001e, XF: 0x00e0, LABELSST: 0x00fd,
  LABEL: 0x0204, NUMBER: 0x0203, RK: 0x027e, MULRK: 0x00bd, BOOLERR: 0x0205, FORMULA: 0x0006,
  STRING: 0x0207, BLANK: 0x0201, SHRFMLA: 0x04bc, DIMENSIONS: 0x0200
};

export function record(type, body = []) {
  return [...u16(type), ...u16(body.length), ...body];
}

export function rkInt(value, hundredths = false) {
  return (((value << 2) | 2 | (hundredths ? 1 : 0)) >>> 0);
}

function unicode(text, cchBytes, wide) {
  const head = cchBytes === 1 ? [text.length & 255] : u16(text.length);
  const out = [...head, wide ? 1 : 0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (wide) out.push(c & 255, c >> 8);
    else out.push(c & 255);
  }
  return out;
}

const isWide = (text) => /[^\u0000-ÿ]/.test(text);

function buildSst(strings, total, limit, splitWide) {
  const records = [];
  let body = [...u32(total), ...u32(strings.length)];
  let type = T.SST;
  const flush = () => {
    records.push(record(type, body));
    type = T.CONTINUE;
    body = [];
  };
  for (const text of strings) {
    const wide = isWide(text);
    const size = wide ? 2 : 1;
    if (body.length + 3 + size > limit) flush();
    body.push(...u16(text.length), wide ? 1 : 0);
    let at = 0;
    let width = wide;
    while (at < text.length) {
      const unit = width ? 2 : 1;
      if (body.length + unit > limit) {
        flush();
        if (splitWide && (!width || !isWide(text.slice(at)))) width = !width;
        body.push(width ? 1 : 0);
        continue;
      }
      const c = text.charCodeAt(at++);
      if (width) body.push(c & 255, c >> 8);
      else body.push(c & 255);
    }
  }
  records.push(record(type, body));
  return records;
}

function cellRecords(cell, sstIndex) {
  const { row, col } = cell;
  const xf = cell.xf !== undefined ? cell.xf : cell.date ? 1 : cell.pct ? 3 : 0;
  const head = [...u16(row), ...u16(col), ...u16(xf)];
  if (cell.s !== undefined) return [record(T.LABELSST, [...head, ...u32(sstIndex(cell.s))])];
  if (cell.n !== undefined) return [record(T.NUMBER, [...head, ...f64(cell.n)])];
  if (cell.rk !== undefined) return [record(T.RK, [...head, ...u32(cell.rk)])];
  if (cell.b !== undefined) return [record(T.BOOLERR, [...head, cell.b ? 1 : 0, 0])];
  if (cell.e !== undefined) return [record(T.BOOLERR, [...head, cell.e, 1])];
  if (cell.label !== undefined) {
    if (cell.bytes) return [record(T.LABEL, [...head, ...u16(cell.bytes.length), ...cell.bytes])];
    return [record(T.LABEL, [...head, ...unicode(cell.label, 2, isWide(cell.label))])];
  }
  if (cell.blank) return [record(T.BLANK, head)];
  if (cell.mulrk) {
    const body = [...u16(row), ...u16(col)];
    for (const rk of cell.mulrk) body.push(...u16(xf), ...u32(rk));
    body.push(...u16(col + cell.mulrk.length - 1));
    return [record(T.MULRK, body)];
  }
  if (cell.f !== undefined) return [record(T.FORMULA, [...head, ...f64(cell.f), 0, 0, 0, 0, 0, 0, 0, 0])];
  if (cell.fb !== undefined) return [record(T.FORMULA, [...head, 1, 0, cell.fb ? 1 : 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0])];
  if (cell.fe !== undefined) return [record(T.FORMULA, [...head, 2, 0, cell.fe, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0])];
  if (cell.fs !== undefined) {
    const list = [record(T.FORMULA, [...head, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0])];
    if (cell.shared) list.push(record(T.SHRFMLA, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    list.push(record(T.STRING, unicode(cell.fs, 2, isWide(cell.fs))));
    return list;
  }
  throw new Error('unknown cell spec');
}

export function buildXls(spec = {}) {
  const biff5 = spec.biff5 === true;
  const version = biff5 ? 0x0500 : 0x0600;
  const sheets = spec.sheets || [];
  const xfs = spec.xfs || [0, 14, 164, 9];
  const formats = spec.formats || [{ ifmt: 164, text: 'yyyy-mm-dd' }];
  const strings = [];
  const index = new Map();
  let total = 0;
  const sstIndex = (text) => {
    total++;
    if (!index.has(text)) {
      index.set(text, strings.length);
      strings.push(text);
    }
    return index.get(text);
  };
  const sheetRecords = sheets.map((sheet) => {
    const kind = sheet.kind || 0;
    const list = [record(T.BOF, [...u16(version), ...u16(kind === 2 ? 0x0020 : 0x0010), ...u16(0x0dbb), ...u16(0x07cc), ...(biff5 ? [] : [...u32(0), ...u32(6)])])];
    if (kind === 0) {
      list.push(record(T.DIMENSIONS, biff5 ? new Array(10).fill(0) : new Array(14).fill(0)));
      for (const cell of sheet.cells || []) list.push(...cellRecords(cell, sstIndex));
    }
    for (const extra of sheet.extra || []) list.push(extra);
    list.push(record(T.EOF));
    return list;
  });

  const globals = [record(T.BOF, [...u16(version), ...u16(0x0005), ...u16(0x0dbb), ...u16(0x07cc), ...(biff5 ? [] : [...u32(0), ...u32(6)])])];
  if (spec.filepass) globals.push(record(T.FILEPASS, [1, 0, 1, 0, 1, 0]));
  globals.push(record(T.CODEPAGE, u16(spec.codepage || (biff5 ? 1252 : 1200))));
  globals.push(record(T.DATEMODE, u16(spec.dateMode || 0)));
  for (const f of formats) globals.push(biff5 ? record(T.FORMAT5, [...u16(f.ifmt), f.text.length, ...Array.from(f.text).map((c) => c.charCodeAt(0))]) : record(T.FORMAT, [...u16(f.ifmt), ...unicode(f.text, 2, false)]));
  for (const ifmt of xfs) globals.push(record(T.XF, [...u16(0), ...u16(ifmt), ...new Array(16).fill(0)]));
  const boundIndex = globals.length;
  const nameBytes = (name, raw) => {
    if (!biff5) return unicode(name, 1, isWide(name));
    const bytes = raw || Array.from(name).map((c) => c.charCodeAt(0));
    return [bytes.length, ...bytes];
  };
  sheets.forEach((sheet) => globals.push(record(T.BOUNDSHEET, [...u32(0), sheet.hidden || 0, sheet.kind || 0, ...nameBytes(sheet.name, sheet.nameBytes)])));
  let sstAt = -1;
  const sstList = !biff5 && strings.length > 0 ? buildSst(strings, total, spec.sstLimit || 8000, spec.splitWide === true) : [];
  for (const r of sstList) globals.push(r);
  if (sstList.length) sstAt = boundIndex + sheets.length;
  globals.push(record(T.EOF));

  const globalLength = globals.reduce((n, r) => n + r.length, 0);
  let at = globalLength;
  const starts = sheetRecords.map((list) => {
    const start = at;
    at += list.reduce((n, r) => n + r.length, 0);
    return start;
  });
  sheets.forEach((sheet, i) => {
    const pos = sheet.pos !== undefined ? sheet.pos : starts[i];
    const r = globals[boundIndex + i];
    r.splice(4, 4, ...u32(pos));
  });

  const out = [];
  const map = { records: [], sheets: [], sst: null, boundsheets: [] };
  const emit = (r, tag) => {
    map.records.push({ type: r[0] | (r[1] << 8), at: out.length, length: r.length, tag });
    for (const b of r) out.push(b);
  };
  globals.forEach((r, i) => {
    emit(r, 'globals');
    if (i >= boundIndex && i < boundIndex + sheets.length) map.boundsheets.push(map.records[map.records.length - 1]);
  });
  if (sstAt >= 0) map.sst = map.records.filter((r) => r.type === T.SST || (r.type === T.CONTINUE && r.at > map.records.find((x) => x.type === T.SST).at));
  sheetRecords.forEach((list, i) => {
    const first = map.records.length;
    list.forEach((r) => emit(r, `sheet${i}`));
    map.sheets.push({ start: starts[i], end: at, records: map.records.slice(first) });
  });
  return { bytes: Uint8Array.from(out), map, strings };
}

export function cellsOf(sheet) {
  return sheet.rows.flatMap((row) => row.cells.map((c) => `${c.letters}${c.row}:${c.kind}:${c.value}`));
}

export function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
