import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from '../vendor/fflate.module.js';
import { runPipeline } from '../js/core/pipeline.js';
import { textReport } from '../js/core/report.js';
import { damage, caseSeed } from './damage.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { SaxesParser } = createRequire(join(root, 'package.json'))('saxes');

const CASES = [
  { ext: 'docx', stem: 'libreoffice-tdf156267', kind: 'crlf', seed: 0, about: 'text-mode transfer: every line break gained or lost a carriage return' },
  { ext: 'docx', stem: 'libreoffice-tdf123705', kind: 'head', seed: 0, about: 'start of the file cut off, central directory kept' },
  { ext: 'docx', stem: 'libreoffice-tdf120551', kind: 'bitflip', seed: 0, about: 'single bit errors inside the compressed data' },
  { ext: 'xlsx', stem: 'oxml-sdk-Pivot3', kind: 'crlf', seed: 2, about: 'text-mode transfer, workbook with a pivot table' },
  { ext: 'xlsx', stem: 'oxml-sdk-worksheets', kind: 'head', seed: 1, about: 'start of the file cut off, central directory kept' },
  { ext: 'xlsx', stem: 'poi-NumberFormatApproxTests', kind: 'crlf', seed: 0, about: 'text-mode transfer, many number formats' },
  { ext: 'pptx', stem: 'libreoffice-n821567', kind: 'crlf', seed: 0, about: 'text-mode transfer, deck with pictures' },
  { ext: 'pptx', stem: 'libreoffice-chart_pt_color_bg1', kind: 'head', seed: 0, about: 'start of the file cut off, deck with a chart' },
  { ext: 'pptx', stem: 'libreoffice-bnc591147', kind: 'bitflip', seed: 1, about: 'single bit errors inside the compressed data' }
];

const FAMILY = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => {
    ok = false;
  });
  try {
    parser.write(text).close();
  } catch {
    ok = false;
  }
  return ok;
}

function arg(name, fallback) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : fallback;
}

function checklist(rows) {
  const lines = [];
  lines.push('# Seam: check repaired files in Microsoft Office');
  lines.push('');
  lines.push('Purpose: confirm that a file Seam labels **Repaired** opens in Microsoft Office with no repair prompt. Seam cannot run Office, so this is the one check only you can do.');
  lines.push('');
  lines.push('## For each of the 9 folders');
  lines.push('');
  lines.push('1. Open `repaired.*` in Word, Excel or PowerPoint (Windows or Mac). If the file opens in Protected View, click Enable Editing.');
  lines.push('2. Look for a dialog such as "We found a problem with some content" or "PowerPoint found a problem with content". If it appears, close it with No, do not click Repair or Yes, and tick the Office column "prompt".');
  lines.push('3. Open `repaired.*` again in LibreOffice and note whether it opens.');
  lines.push('4. Only if a prompt appeared: open `original.*` the same way. If the original gives the same prompt, the prompt does not come from Seam.');
  lines.push('5. For a prompt on `repaired.*` only: keep `repaired.*`, `damaged.*`, `report.txt` and a screenshot of the dialog.');
  lines.push('');
  lines.push('`damaged.*` is the file Seam was given. It is expected to fail or ask to repair in Office; it is there so you can see the before.');
  lines.push('');
  lines.push('## Results');
  lines.push('');
  lines.push('| # | Folder | Office: clean / prompt | LibreOffice: clean / fails | Original also prompts | Notes |');
  lines.push('|---|--------|------------------------|----------------------------|-----------------------|-------|');
  for (const row of rows) lines.push(`| ${row.number} | ${row.folder} | | | | |`);
  lines.push('');
  lines.push('## What to send back');
  lines.push('');
  lines.push('The filled table and, for each prompt, the four items from step 5. A file with no prompt in Office is a pass; nothing else is needed for it.');
  lines.push('');
  lines.push('## What each folder tests');
  lines.push('');
  for (const row of rows) lines.push(`- ${row.number} ${row.folder}: ${row.about}. Seam read: ${row.outcome}.`);
  lines.push('');
  return lines.join('\n');
}

const out = resolve(arg('--out', join(root, 'results', 'work', 'office-kit')));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const zipEntries = {};
const rows = [];
const encoder = new TextEncoder();
let failed = 0;

for (let i = 0; i < CASES.length; i++) {
  const one = CASES[i];
  const number = String(i + 1).padStart(2, '0');
  const folder = `${number}-${FAMILY[one.ext]}-${one.kind}-${one.stem.replace(/^(libreoffice|oxml-sdk|poi)-/, '')}`;
  const original = new Uint8Array(readFileSync(join(root, 'corpus', 'cache', 'files', `${one.stem}.${one.ext}`)));
  const damaged = damage(original, one.kind, caseSeed(one.stem, one.kind, one.seed)).bytes;
  const name = `${one.stem}.${one.ext}`;
  const result = await runPipeline(
    { name, size: damaged.length, buffer: damaged.slice().buffer },
    { isWellFormed: async (text) => wellFormed(text), progress: () => {} }
  );
  if (result.outcome !== 'repaired' || !result.output) {
    console.error(`${folder}: expected Repaired, got ${result.outcome}`);
    failed++;
    continue;
  }
  const report = encoder.encode(textReport(name, damaged.length, result));
  const files = { [`damaged.${one.ext}`]: damaged, [`repaired.${one.ext}`]: new Uint8Array(result.output.bytes), [`original.${one.ext}`]: original, 'report.txt': report };
  mkdirSync(join(out, folder), { recursive: true });
  for (const [file, bytes] of Object.entries(files)) {
    writeFileSync(join(out, folder, file), bytes);
    zipEntries[`seam-office-check/${folder}/${file}`] = [bytes, { level: file.endsWith('.txt') ? 6 : 0 }];
  }
  rows.push({ number, folder, about: one.about, outcome: 'Repaired' });
  console.log(`${folder}: Repaired, ${result.output.bytes.length} bytes`);
}

if (failed > 0) process.exit(1);

const sheet = encoder.encode(checklist(rows));
writeFileSync(join(out, 'CHECKLIST.md'), sheet);
zipEntries['seam-office-check/CHECKLIST.md'] = [sheet, { level: 6 }];
const archive = zipSync(zipEntries);
writeFileSync(join(out, 'seam-office-check.zip'), archive);
console.log(`wrote ${join(out, 'seam-office-check.zip')} (${archive.length} bytes)`);
