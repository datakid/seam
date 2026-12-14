import { readXls, XLS_CODES } from '../../../js/core/legacy/xls.js';
import { buildXls, cellsOf, prng, record, rkInt, T } from './xls-build.mjs';

const codes = (r) => r.findings.map((f) => f.code);

const DATA = {
  name: 'Data',
  cells: [
    { row: 0, col: 0, s: 'Hello' }, { row: 0, col: 1, n: 1.5 }, { row: 0, col: 2, b: true }, { row: 0, col: 3, e: 7 },
    { row: 1, col: 0, rk: rkInt(42) }, { row: 1, col: 1, rk: rkInt(1234, true) },
    { row: 2, col: 0, mulrk: [rkInt(10), rkInt(20), rkInt(30)] },
    { row: 3, col: 0, label: 'lab' }, { row: 3, col: 1, f: 2.5 }, { row: 3, col: 2, fs: 'formula text' }, { row: 3, col: 3, fs: 'after shared', shared: true },
    { row: 3, col: 4, fb: true }, { row: 3, col: 5, fe: 0x2a },
    { row: 4, col: 0, blank: true }, { row: 5, col: 0, n: 36526, date: true }
  ]
};

const DATA_CELLS = [
  'A1:inlineStr:Hello', 'B1:n:1.5', 'C1:b:1', 'D1:e:#DIV/0!', 'A2:n:42', 'B2:n:12.34', 'A3:n:10', 'B3:n:20', 'C3:n:30',
  'A4:inlineStr:lab', 'B4:n:2.5', 'C4:inlineStr:formula text', 'D4:inlineStr:after shared', 'E4:b:1', 'F4:e:#N/A', 'A6:n:36526'
];

const LONG = ['alpha', 'bravo charlie delta echo foxtrot golf hotel india juliet kilo lima', 'Журнал для проверки строки в таблице', 'mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu', 'end'];

function twoSheets() {
  return buildXls({ sheets: [DATA, { name: 'Second', hidden: 1, cells: [{ row: 0, col: 0, s: 'Hello' }, { row: 1, col: 0, s: 'again' }] }] });
}

function checkShape(t, r) {
  t.assert(Array.isArray(r.sheets) && Array.isArray(r.findings), 'result shape');
  for (const f of r.findings) t.assert(XLS_CODES.includes(f.code), f.code);
  for (const sheet of r.sheets) {
    t.assert(typeof sheet.name === 'string' && sheet.name.length > 0 && sheet.name.length <= 31, 'sheet name');
    let last = 0;
    for (const row of sheet.rows) {
      t.assert(row.row > last, 'rows ascend');
      last = row.row;
      let lastCol = -1;
      for (const c of row.cells) {
        t.assert(['inlineStr', 'n', 'b', 'e'].includes(c.kind), 'cell kind');
        t.assert(typeof c.value === 'string', 'cell value');
        const index = c.letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
        t.assert(index > lastCol && index <= 256, 'columns ascend and stay in range');
        lastCol = index;
      }
    }
  }
}

export function cases(t) {
  const list = [];
  const add = (name, fn) => list.push([name, fn]);

  add('every cell kind reads exactly, with no findings', () => {
    const r = twoSheets();
    const out = readXls(r.bytes);
    t.eq(out.sheets.map((s) => s.name), ['Data', 'Second']);
    t.eq(out.sheets.map((s) => s.hidden), [false, true]);
    t.eq(cellsOf(out.sheets[0]), DATA_CELLS);
    t.eq(cellsOf(out.sheets[1]), ['A1:inlineStr:Hello', 'A2:inlineStr:again']);
    t.eq(out.findings, []);
    t.eq(out.stats.sheets, 2);
  });

  add('the string table split across continue records reads every string, whatever the split', () => {
    for (const sstLimit of [24, 31, 40, 57, 100, 8000]) {
      for (const splitWide of [false, true]) {
        const cells = LONG.map((s, i) => ({ row: i, col: 0, s }));
        const out = readXls(buildXls({ sstLimit, splitWide, sheets: [{ name: 'S', cells }] }).bytes);
        t.eq(out.sheets[0].rows.map((row) => row.cells[0].value), LONG, `limit ${sstLimit} wide ${splitWide}`);
        t.eq(out.findings, []);
      }
    }
  });

  add('a 1904 workbook shifts date formatted numbers only', () => {
    const cells = [
      { row: 0, col: 0, n: 35064, date: true }, { row: 0, col: 1, n: 35064 }, { row: 0, col: 2, n: 35064, xf: 2 }, { row: 0, col: 3, n: 0.5, pct: true }
    ];
    const out = readXls(buildXls({ dateMode: 1, sheets: [{ name: 'S', cells }] }).bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:n:36526', 'B1:n:35064', 'C1:n:36526', 'D1:n:0.5']);
    const plain = readXls(buildXls({ sheets: [{ name: 'S', cells }] }).bytes);
    t.eq(cellsOf(plain.sheets[0]), ['A1:n:35064', 'B1:n:35064', 'C1:n:35064', 'D1:n:0.5']);
  });

  add('sheet names that Excel would refuse are made valid and reported, chart sheets are left out', () => {
    const names = ['a/b', 'x'.repeat(40), '', 'dup', 'DUP', "'quoted'", 'ok'];
    const sheets = names.map((name, i) => ({ name, cells: [{ row: 0, col: 0, n: i }] }));
    sheets.splice(2, 0, { name: 'Chart', kind: 2 });
    const out = readXls(buildXls({ sheets }).bytes);
    t.eq(out.sheets.map((s) => s.name), ['a_b', 'x'.repeat(31), 'Sheet3', 'dup', 'DUP (2)', 'quoted', 'ok']);
    t.eq(out.sheets.map((s) => cellsOf(s)[0]), ['A1:n:0', 'A1:n:1', 'A1:n:2', 'A1:n:3', 'A1:n:4', 'A1:n:5', 'A1:n:6']);
    t.assert(codes(out).includes('XLS_SHEET_NAME_FIXED'));
  });

  add('a protected workbook gives no cells and says so', () => {
    const out = readXls(buildXls({ filepass: true, sheets: [DATA] }).bytes);
    t.eq(out.sheets, []);
    t.eq(codes(out), ['XLS_ENCRYPTED']);
  });

  add('an old BIFF5 workbook reads its strings in the declared code page', () => {
    const privet = [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2];
    const out = readXls(buildXls({ biff5: true, codepage: 1251, sheets: [{ name: 'Data', nameBytes: privet, cells: [{ row: 0, col: 0, label: 'x', bytes: privet }, { row: 0, col: 1, n: 7 }, { row: 1, col: 0, rk: rkInt(5) }] }] }).bytes);
    t.eq(out.sheets[0].name, 'Привет');
    t.eq(cellsOf(out.sheets[0]), ['A1:inlineStr:Привет', 'B1:n:7', 'A2:n:5']);
    t.eq(out.findings, []);
  });

  add('a record with an unknown type and a sound length is skipped without losing the cells after it', () => {
    const built = buildXls({ sheets: [{ name: 'S', cells: [{ row: 0, col: 0, n: 1 }, { row: 0, col: 1, n: 2 }], extra: [] }] });
    const at = built.map.sheets[0].records[2].at;
    const bytes = new Uint8Array(built.bytes.length + 14);
    bytes.set(built.bytes.subarray(0, at));
    bytes.set(record(0, new Array(10).fill(0)), at);
    bytes.set(built.bytes.subarray(at), at + 14);
    const out = readXls(bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:n:1', 'B1:n:2']);
    t.assert(codes(out).includes('XLS_RECORD_BAD'));
  });

  add('a record header destroyed in the middle of a sheet loses that cell only', () => {
    const cells = Array.from({ length: 12 }, (_, i) => ({ row: i, col: 0, n: i + 1 }));
    const built = buildXls({ sheets: [{ name: 'S', cells }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[5];
    const bytes = built.bytes.slice();
    bytes.fill(0xff, target.at, target.at + 2);
    const out = readXls(bytes);
    t.eq(cellsOf(out.sheets[0]), cells.map((c, i) => `A${i + 1}:n:${i + 1}`).filter((_, i) => i !== 5));
    t.assert(codes(out).includes('XLS_RECORD_BAD'));
  });

  add('a header destroyed in both type and length never lets a wrong value through', () => {
    const cells = Array.from({ length: 12 }, (_, i) => ({ row: i, col: 0, n: i + 1 }));
    const built = buildXls({ sheets: [{ name: 'S', cells }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[5];
    const bytes = built.bytes.slice();
    bytes.fill(0xff, target.at, target.at + 4);
    const out = readXls(bytes);
    const got = cellsOf(out.sheets[0]);
    const all = cells.map((c, i) => `A${i + 1}:n:${i + 1}`);
    t.assert(got.every((line) => all.includes(line)));
    t.assert(!got.includes('A6:n:6'));
    t.assert(got.length >= 9);
    t.assert(codes(out).includes('XLS_RECORD_BAD'));
  });

  add('a truncated stream keeps every cell before the cut and says it was cut', () => {
    const cells = Array.from({ length: 30 }, (_, i) => ({ row: i, col: 0, n: i + 1 }));
    const built = buildXls({ sheets: [{ name: 'S', cells }, { name: 'T', cells: [{ row: 0, col: 0, n: 99 }] }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[20];
    const out = readXls(built.bytes.subarray(0, target.at + 9));
    t.eq(out.sheets[0].rows.length, 20);
    t.eq(cellsOf(out.sheets[0])[19], 'A20:n:20');
    t.assert(codes(out).includes('XLS_TRUNCATED'));
    t.assert(codes(out).includes('XLS_SHEET_LOST'));
    checkShape(t, out);
  });

  add('a stream whose tail is zeros says it was cut when a sheet has no end', () => {
    const cells = Array.from({ length: 30 }, (_, i) => ({ row: i, col: 0, n: i + 1 }));
    const built = buildXls({ sheets: [{ name: 'S', cells }, { name: 'T', cells: [{ row: 0, col: 0, n: 99 }] }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[20];
    const bytes = built.bytes.slice();
    bytes.fill(0, target.at);
    const out = readXls(bytes);
    t.eq(out.sheets[0].rows.length, 20);
    t.assert(codes(out).includes('XLS_TRUNCATED'));
    checkShape(t, out);
  });

  add('zeros after the last end record are padding and give no finding', () => {
    const built = twoSheets();
    const padded = new Uint8Array(built.bytes.length + 2048);
    padded.set(built.bytes);
    const out = readXls(padded);
    t.eq(out.findings, []);
    t.eq(out.stats.sheets, 2);
  });

  add('a hole in the stream drops the records inside it and keeps their neighbours', () => {
    const cells = Array.from({ length: 12 }, (_, i) => ({ row: i, col: 0, n: i + 1 }));
    const built = buildXls({ sheets: [{ name: 'S', cells }] });
    const numbers = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER);
    const holes = [[numbers[3].at + 5, numbers[5].at + 3]];
    const bytes = built.bytes.slice();
    bytes.fill(0, holes[0][0], holes[0][1]);
    const out = readXls(bytes, { holes });
    t.eq(out.sheets[0].rows.map((r) => r.row), [1, 2, 3, 7, 8, 9, 10, 11, 12]);
    t.assert(codes(out).includes('XLS_RECORD_IN_HOLE'));
  });

  add('a lost string table keeps the numbers and reports the missing strings', () => {
    const built = twoSheets();
    const bytes = built.bytes.slice();
    const sst = built.map.sst[0];
    bytes[sst.at] = 0x99;
    bytes[sst.at + 1] = 0x00;
    const out = readXls(bytes);
    t.assert(codes(out).includes('XLS_STRING_MISSING'));
    t.eq(cellsOf(out.sheets[0]).filter((c) => c.startsWith('B1') || c.startsWith('A2') || c.startsWith('A6')), ['B1:n:1.5', 'A2:n:42', 'A6:n:36526']);
    t.assert(!cellsOf(out.sheets[0]).some((c) => c.startsWith('A1:')));
  });

  add('a string table that declares more strings than it holds keeps the ones it has', () => {
    const cells = LONG.map((s, i) => ({ row: i, col: 0, s }));
    const built = buildXls({ sstLimit: 30, sheets: [{ name: 'S', cells }] });
    const bytes = built.bytes.slice();
    new DataView(bytes.buffer).setUint32(built.map.sst[0].at + 8, 500, true);
    const out = readXls(bytes);
    t.eq(out.sheets[0].rows.map((r) => r.cells[0].value), LONG);
    t.assert(codes(out).includes('XLS_STRINGS_SHORT'));
  });

  add('the sheet list damaged or moved is rebuilt by scanning for the sheets', () => {
    const moved = buildXls({ sheets: [{ name: 'One', pos: 3, cells: [{ row: 0, col: 0, n: 1 }] }, { name: 'Two', cells: [{ row: 0, col: 0, n: 2 }] }] });
    const a = readXls(moved.bytes);
    t.eq(a.sheets.map((s) => [s.name, cellsOf(s)[0]]), [['One', 'A1:n:1'], ['Two', 'A1:n:2']]);
    t.assert(codes(a).includes('XLS_SHEET_MOVED'));
    const lost = buildXls({ sheets: [{ name: 'One', cells: [{ row: 0, col: 0, n: 1 }] }, { name: 'Two', cells: [{ row: 0, col: 0, n: 2 }] }] });
    const bytes = lost.bytes.slice();
    for (const b of lost.map.boundsheets) {
      bytes[b.at] = 0x99;
      bytes[b.at + 1] = 0x00;
    }
    const b = readXls(bytes);
    t.eq(b.sheets.map((s) => [s.name, cellsOf(s)[0]]), [['Sheet1', 'A1:n:1'], ['Sheet2', 'A1:n:2']]);
    t.assert(codes(b).includes('XLS_SHEETS_LOST'));
  });

  add('control characters in text are removed and reported', () => {
    const out = readXls(buildXls({ sheets: [{ name: 'S', cells: [{ row: 0, col: 0, s: 'a\u0001b\u0002c\u001fd' }, { row: 0, col: 1, label: 'x\u0002y' }] }] }).bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:inlineStr:abcd', 'B1:inlineStr:xy']);
    t.assert(codes(out).includes('XLS_CHARS_REMOVED'));
  });

  add('text with a zero character is damaged, so the cell is left out instead of keeping half of it', () => {
    const out = readXls(buildXls({ sheets: [{ name: 'S', cells: [{ row: 0, col: 0, s: 'whole' }, { row: 0, col: 1, s: 'cut\u0000\u0000\u0000' }, { row: 0, col: 2, label: 'half\u0000' }, { row: 0, col: 3, s: 'after' }] }] }).bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:inlineStr:whole', 'D1:inlineStr:after']);
    t.assert(codes(out).includes('XLS_STRING_MISSING'));
    t.assert(!codes(out).includes('XLS_CHARS_REMOVED'));
  });

  add('a number whose bytes were zeroed down to a denormal is dropped, zero itself stays', () => {
    const built = buildXls({ sheets: [{ name: 'S', cells: [{ row: 0, col: 0, n: 0 }, { row: 0, col: 1, n: 1.1 }, { row: 0, col: 2, n: 2 }] }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[1];
    const bytes = built.bytes.slice();
    bytes.fill(0, target.at + 4 + 6 + 6, target.at + target.length);
    const out = readXls(bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:n:0', 'C1:n:2']);
    t.assert(codes(out).includes('XLS_CELL_BAD'));
  });

  add('a cell outside the 256 columns is dropped and reported', () => {
    const built = buildXls({ sheets: [{ name: 'S', cells: [{ row: 0, col: 0, n: 1 }, { row: 0, col: 1, n: 2 }] }] });
    const target = built.map.sheets[0].records.filter((r) => r.type === T.NUMBER)[1];
    const bytes = built.bytes.slice();
    new DataView(bytes.buffer).setUint16(target.at + 6, 4000, true);
    const out = readXls(bytes);
    t.eq(cellsOf(out.sheets[0]), ['A1:n:1']);
    t.assert(codes(out).length > 0);
  });

  add('input that is not a workbook never throws and gives no sheets', () => {
    const random = prng(7);
    const noise = Uint8Array.from({ length: 5000 }, () => Math.floor(random() * 256));
    const inputs = [new Uint8Array(0), new Uint8Array(11), new Uint8Array(5000).fill(0xff), noise, Uint8Array.from(record(T.BOF, [0, 6, 5, 0, 0, 0, 0, 0]))];
    for (const bytes of inputs) {
      const out = readXls(bytes);
      checkShape(t, out);
      t.eq(out.sheets.length, 0);
    }
    t.eq(readXls(null).sheets, []);
  });

  add('a zeroed stretch over the start of a chart sheet does not turn its cached numbers into cells', () => {
    const u16 = (v) => [v & 255, (v >> 8) & 255];
    const f64 = (v) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, v, true);
      return Array.from(b);
    };
    const cached = (row, col, v) => record(T.NUMBER, [...u16(row), ...u16(col), ...u16(0), ...f64(v)]);
    const cells = [];
    for (let row = 1; row < 40; row++) cells.push({ row, col: 0, n: row }, { row, col: 1, n: row * 10.5 });
    const chart = { name: 'Chart1', kind: 2, extra: [record(0x1033), record(0x1034), record(0x1007, new Array(12).fill(0)), record(0x1033), record(T.DIMENSIONS, new Array(14).fill(0)), cached(1, 0, 777.5), cached(2, 0, 778.5), cached(3, 0, 779.5)] };
    const built = buildXls({ sheets: [{ name: 'Data', cells }, chart] });
    const whole = cellsOf(readXls(built.bytes).sheets[0]);
    t.eq(whole.length, cells.length);
    const sheetOne = built.map.sheets[0].records;
    const chartRecords = built.map.sheets[1].records;
    const from = sheetOne[Math.floor(sheetOne.length / 2)].at;
    const to = chartRecords[3].at;
    for (const declared of [false, true]) {
      const bytes = built.bytes.slice();
      bytes.fill(0, from, to);
      const out = readXls(bytes, declared ? { holes: [[from, to]] } : {});
      const read = out.sheets.length ? cellsOf(out.sheets[0]) : [];
      for (const cell of read) t.assert(whole.includes(cell), `declared ${declared}: ${cell} is not a cell of the undamaged sheet`);
      t.assert(!read.some((cell) => /77\d\.5/.test(cell)), `declared ${declared}: cached chart numbers read as cells`);
      t.assert(codes(out).includes('XLS_RECORD_IN_HOLE'), `declared ${declared}: the damage is not reported`);
    }
  });

  add('damage of every kind never throws, and what is read stays well formed', () => {
    const base = twoSheets();
    for (let seed = 1; seed <= 300; seed++) {
      const random = prng(seed * 7919);
      const bytes = base.bytes.slice();
      const mode = seed % 4;
      let holes;
      if (mode === 0) for (let k = 0, n = 1 + Math.floor(random() * 8); k < n; k++) bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      let input = bytes;
      if (mode === 1) input = bytes.subarray(0, Math.floor(random() * bytes.length));
      if (mode === 2) {
        const from = Math.floor(random() * bytes.length);
        holes = [[from, Math.min(bytes.length, from + 1 + Math.floor(random() * 300))]];
        bytes.fill(0, holes[0][0], holes[0][1]);
      }
      if (mode === 3) for (let k = 0; k < 40; k++) bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      checkShape(t, readXls(input, holes ? { holes } : {}));
    }
  });

  return list;
}
