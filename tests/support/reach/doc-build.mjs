const PAIRS = 93;
const FIB_SIZE = 32 + 2 + 28 + 2 + 88 + 2 + PAIRS * 8;
const TEXT_AT = 0x800;

function put16(bytes, at, value) {
  bytes[at] = value & 0xff;
  bytes[at + 1] = (value >>> 8) & 0xff;
}

function put32(bytes, at, value) {
  put16(bytes, at, value & 0xffff);
  put16(bytes, at + 2, (value >>> 16) & 0xffff);
}

const CP1252 = new Map([[0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2013, 0x96], [0x2014, 0x97], [0x20ac, 0x80], [0x2026, 0x85]]);

function narrowBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i] = c < 0x100 ? c : CP1252.get(c);
  }
  return out;
}

function wideBytes(text) {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) put16(out, i * 2, text.charCodeAt(i));
  return out;
}

export function buildDocStreams(options = {}) {
  const pieces = options.pieces || [{ text: options.text || '', wide: Boolean(options.wide) }];
  const ccp = { text: 0, ftn: 0, hdd: 0, mcr: 0, atn: 0, edn: 0, txbx: 0, hdrTxbx: 0, ...(options.ccp || {}) };
  const total = pieces.reduce((n, p) => n + p.text.length, 0);
  if (!options.ccp || options.ccp.text === undefined) ccp.text = total - ccp.ftn - ccp.hdd - ccp.mcr - ccp.atn - ccp.edn - ccp.txbx - ccp.hdrTxbx;
  const layout = [];
  let at = options.textAt || TEXT_AT;
  for (const piece of pieces) {
    const data = piece.wide ? wideBytes(piece.text) : narrowBytes(piece.text);
    const place = piece.at === undefined ? at : piece.at;
    layout.push({ place, data, wide: Boolean(piece.wide), length: piece.text.length });
    at = Math.max(at, place + data.length);
  }
  const word = new Uint8Array(options.wordLength || Math.max(at, FIB_SIZE));
  put16(word, 0, options.ident === undefined ? 0xa5ec : options.ident);
  put16(word, 2, options.nFib === undefined ? 0xc1 : options.nFib);
  let flags = options.table === 0 ? 0 : 0x0200;
  if (options.complex) flags |= 0x0004;
  if (options.encrypted) flags |= 0x0100;
  put16(word, 0x0a, flags);
  put32(word, 0x18, options.fcMin === undefined ? TEXT_AT : options.fcMin);
  put32(word, 0x1c, options.fcMac === undefined ? at : options.fcMac);
  put16(word, 32, 14);
  put16(word, 34 + 28, 22);
  const lw = 34 + 28 + 2;
  put32(word, lw + 3 * 4, ccp.text);
  put32(word, lw + 4 * 4, ccp.ftn);
  put32(word, lw + 5 * 4, ccp.hdd);
  put32(word, lw + 6 * 4, ccp.mcr);
  put32(word, lw + 7 * 4, ccp.atn);
  put32(word, lw + 8 * 4, ccp.edn);
  put32(word, lw + 9 * 4, ccp.txbx);
  put32(word, lw + 10 * 4, ccp.hdrTxbx);
  const countAt = lw + 88;
  put16(word, countAt, PAIRS);

  const n = layout.length;
  const plc = new Uint8Array((n + 1) * 4 + n * 8);
  let cp = 0;
  layout.forEach((p, i) => {
    put32(plc, i * 4, cp);
    cp += p.length;
    const pcd = (n + 1) * 4 + i * 8;
    put32(plc, pcd + 2, p.wide ? p.place : (p.place * 2) | 0x40000000);
  });
  put32(plc, n * 4, cp);
  const clx = new Uint8Array(5 + plc.length);
  clx[0] = 2;
  put32(clx, 1, plc.length);
  clx.set(plc, 5);
  const prc = options.prc ? new Uint8Array([1, options.prc.length & 0xff, 0, ...options.prc]) : new Uint8Array(0);
  const clxAt = options.tablePad || 0;
  const noteLists = [];
  const notes = options.notes || {};
  for (const [kind, refPair, txtPair] of [['footnotes', 2, 3], ['endnotes', 46, 47]]) {
    const list = notes[kind];
    if (!list) continue;
    const refs = new Uint8Array((list.refs.length + 1) * 4 + list.refs.length * 2);
    list.refs.forEach((value, i) => put32(refs, i * 4, value));
    put32(refs, list.refs.length * 4, ccp.text);
    const starts = new Uint8Array((list.starts.length + 2) * 4);
    list.starts.forEach((value, i) => put32(starts, i * 4, value));
    put32(starts, list.starts.length * 4, ccp[kind === 'footnotes' ? 'ftn' : 'edn'] - 1);
    put32(starts, (list.starts.length + 1) * 4, ccp[kind === 'footnotes' ? 'ftn' : 'edn']);
    noteLists.push([refPair, refs], [txtPair, starts]);
  }
  const noteBytes = noteLists.reduce((n, [, bytes]) => n + bytes.length, 0);
  const table = new Uint8Array(clxAt + prc.length + clx.length + noteBytes);
  table.set(prc, clxAt);
  table.set(clx, clxAt + prc.length);
  let noteAt = clxAt + prc.length + clx.length;
  for (const [pair, bytes] of noteLists) {
    table.set(bytes, noteAt);
    put32(word, countAt + 2 + pair * 8, noteAt);
    put32(word, countAt + 2 + pair * 8 + 4, bytes.length);
    noteAt += bytes.length;
  }
  if (!options.noClx) {
    put32(word, countAt + 2 + 33 * 8, clxAt);
    put32(word, countAt + 2 + 33 * 8 + 4, prc.length + clx.length);
  }
  for (const p of layout) word.set(p.data, p.place);
  return { word, table, ccp };
}

export function buildWord6(options = {}) {
  const text = options.text || '';
  const units = options.units;
  const bytes = options.bytes || (units ? Uint8Array.from(units.flatMap((u) => [u & 0xff, u >> 8])) : narrowBytes(text));
  const fcMin = 0x300;
  const fonts = options.fonts || [[0, 'Times New Roman'], [2, 'Symbol']];
  const fontData = [];
  for (const [chs, name] of fonts) {
    const body = [0x12, 0x90, 0x01, chs, 0, ...Array.from(name, (c) => c.charCodeAt(0)), 0];
    fontData.push(body.length, ...body);
  }
  const fontAt = fcMin + bytes.length + 16;
  const word = new Uint8Array(fontAt + fontData.length + 2 + 16);
  put16(word, 0, options.ident === undefined ? 0xa5dc : options.ident);
  put16(word, 2, 101);
  put16(word, 6, options.lid || 0x0409);
  put32(word, 0x18, fcMin);
  put32(word, 0x1c, fcMin + bytes.length);
  put32(word, 0x34, units ? units.length : bytes.length);
  word.set(bytes, fcMin);
  put32(word, 0xd0, fontAt);
  put32(word, 0xd4, fontData.length + 2);
  put16(word, fontAt, fontData.length + 2);
  word.set(fontData, fontAt + 2);
  return { word };
}

export function streamsFor(built, options = {}) {
  const out = { word: { bytes: built.word, holes: options.holes || [] } };
  const name = options.tableName || (built.word[0x0b] & 0x02 ? '1Table' : '0Table');
  out[name] = { bytes: built.table, holes: [] };
  return out;
}
