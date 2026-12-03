import { unzipSync, strFromU8 } from '../../../vendor/fflate.module.js';
import { runPipeline } from '../../../js/core/pipeline.js';
import { copy } from '../../../js/copy.js';
import { damage, KINDS } from '../../../tools/damage.mjs';
import { buildCfb, patternBytes } from '../reach/cfb-build.mjs';
import { buildXls, rkInt } from './xls-build.mjs';

const SHEETS = ['Orders', 'People', 'Totals'].map((name, s) => ({
  name,
  hidden: s === 2 ? 1 : 0,
  cells: Array.from({ length: 70 }, (_, i) => [
    { row: i, col: 0, s: `${name} item ${i} with a longer label to fill the string table` },
    { row: i, col: 1, n: i * 1.5 + s },
    { row: i, col: 2, rk: rkInt(i + 100 * s) },
    { row: i, col: 3, b: i % 2 === 0 }
  ]).flat()
}));

export function xlsFile(options = {}) {
  const book = buildXls({ sstLimit: options.sstLimit || 900, splitWide: options.splitWide === true, filepass: options.filepass === true, sheets: options.sheets || SHEETS });
  const cfb = buildCfb([{ path: 'Workbook', data: book.bytes }, { path: '\u0005SummaryInformation', data: patternBytes(300, 3) }], options.container || {});
  return cfb.bytes;
}

const ALTERING = new Set(['bitflip', 'crlf']);

const inputFor = (bytes, name) => ({ name, size: bytes.length, buffer: bytes.slice().buffer });

function cellsOf(output) {
  const files = unzipSync(output);
  const book = strFromU8(files['xl/workbook.xml']);
  const names = [...book.matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => m[1]);
  const cells = new Map();
  names.forEach((name, i) => {
    const xml = strFromU8(files[`xl/worksheets/sheet${i + 1}.xml`]);
    for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/g)) cells.set(`${name}|${m[1]}`, m[2] || '');
  });
  return { names, cells };
}

export function cases(t, env) {
  const list = [];
  const add = (name, fn) => list.push([name, fn]);
  const run = (bytes, name = 'book.xls') => runPipeline(inputFor(bytes, name), env);

  add('a valid old workbook with empty sheets says so instead of reporting a failure to read', async () => {
    const result = await run(xlsFile({ sheets: [{ name: 'Empty', cells: [] }] }));
    t.eq(result.outcome, 'failed');
    t.eq(result.output, null);
    t.assert(result.sentence.includes('hold no text or numbers'), result.sentence);
  });

  add('a healthy old workbook comes out as a verified new workbook with every cell', async () => {
    for (const container of [{}, { version: 4 }]) {
      const result = await run(xlsFile({ container }));
      t.eq(result.outcome, 'salvaged');
      t.eq(result.detected.chip, 'XLS');
      t.eq(result.sentence, copy.legacyXls.salvaged);
      t.eq(result.findings.map((f) => f.code), ['SALVAGE_TEXT_ONLY']);
      t.eq(result.output.name, 'book (salvaged).xlsx');
      t.assert(result.verified && result.output.bytes.length > 1000, 'verified output');
      const { names, cells } = cellsOf(result.output.bytes);
      t.eq(names, ['Orders', 'People', 'Totals']);
      t.eq(cells.size, 3 * 70 * 4);
      t.assert(cells.get('Orders|A1').includes('Orders item 0'));
      t.assert(cells.get('People|B3').includes('4'));
      t.assert(result.preview.startsWith('Orders'));
      const again = await runPipeline(inputFor(result.output.bytes, 'book (salvaged).xlsx'), env);
      t.eq(again.outcome, 'noProblems');
    }
  });

  add('a workbook protected the old way is not supported and says why', async () => {
    const result = await run(xlsFile({ filepass: true }));
    t.eq(result.outcome, 'notSupported');
    t.eq(result.sentence, copy.legacyXls.encrypted);
    t.eq(result.output, null);
  });

  add('a workbook stream that holds no workbook fails with the reason', async () => {
    const bytes = buildCfb([{ path: 'Workbook', data: patternBytes(6000, 4) }]).bytes;
    const result = await run(bytes);
    t.eq(result.outcome, 'failed');
    t.assert(result.findings.some((f) => f.code === 'XLS_NO_BOF'));
    t.assert(result.sentence.includes(copy.reasons.nothing));
  });

  add('damage to the container gives a smaller workbook that holds only what the undamaged one holds', async () => {
    const bytes = xlsFile();
    const whole = cellsOf((await run(bytes)).output.bytes).cells;
    let salvaged = 0;
    for (const kind of KINDS) {
      for (let seed = 1; seed <= 6; seed++) {
        const result = await run(damage(bytes, kind, seed * 977 + kind.length, kind === 'concat' ? { other: bytes } : null).bytes);
        t.assert(['salvaged', 'failed', 'notSupported'].includes(result.outcome), `${kind} ${seed}: ${result.outcome}`);
        for (const f of result.findings) t.assert(f.text.length > 0, f.code);
        if (result.outcome !== 'salvaged') continue;
        salvaged++;
        const { cells } = cellsOf(result.output.bytes);
        if (!ALTERING.has(kind)) for (const [key, value] of cells) t.assert(whole.get(key) === value, `${kind} ${seed}: ${key} is not in the undamaged workbook`);
        else for (const [key, value] of cells) t.assert(!value.includes('\u0000'), `${kind} ${seed}: ${key} holds a NUL character`);
        const again = await runPipeline(inputFor(result.output.bytes, 'x.xlsx'), env);
        t.eq(again.outcome, 'noProblems', `${kind} ${seed}: the output is not clean`);
      }
    }
    t.assert(salvaged >= 30, `only ${salvaged} damaged files were salvaged`);
  });

  add('a workbook cut in the middle keeps its first sheets and reports the cut', async () => {
    const bytes = xlsFile();
    const cut = bytes.subarray(0, Math.floor(bytes.length * 0.85));
    const result = await run(cut);
    t.eq(result.outcome, 'salvaged');
    t.assert(result.findings.some((f) => f.code === 'XLS_TRUNCATED' || f.code === 'XLS_SHEET_LOST'), 'the cut is reported');
    const { names, cells } = cellsOf(result.output.bytes);
    t.assert(names.includes('Orders') && cells.size > 100, 'the first sheet is kept');
  });

  return list;
}
