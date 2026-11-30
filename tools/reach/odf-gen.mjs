import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { loadManifest, cachePath } from '../corpus-fetch.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'corpus/cache/reach/odf-gen');
const manifestPath = join(root, 'corpus/reach/manifest.json');
const TARGET = {
  docx: 'odt', docm: 'odt', dotx: 'ott', dotm: 'ott',
  xlsx: 'ods', xlsm: 'ods', xltx: 'ots', xltm: 'ots',
  pptx: 'odp', pptm: 'odp', ppsx: 'odp', ppsm: 'odp', potx: 'otp', potm: 'otp'
};
const DRAWINGS = Number(process.argv.includes('--drawings') ? process.argv[process.argv.indexOf('--drawings') + 1] : '24');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const version = execFileSync('soffice', ['--version'], { encoding: 'utf8' }).trim();
const profile = join(tmpdir(), `seam-gen-${process.pid}`);

function convert(files, target, work, extra = []) {
  mkdirSync(work, { recursive: true });
  for (let i = 0; i < files.length; i += 20) {
    try {
      execFileSync('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--norestore', ...extra, '--convert-to', target, '--outdir', work, ...files.slice(i, i + 20)], { stdio: 'ignore', timeout: 600000 });
    } catch {
      continue;
    }
  }
}

const healthy = loadManifest('healthy').filter((e) => existsSync(cachePath(e)) && TARGET[e.ext]).sort((a, b) => a.id.localeCompare(b.id));
mkdirSync(outDir, { recursive: true });
const rows = [];
const work = join(tmpdir(), `seam-gen-work-${process.pid}`);
rmSync(work, { recursive: true, force: true });

const byTarget = new Map();
for (const entry of healthy) {
  const target = TARGET[entry.ext];
  if (!byTarget.has(target)) byTarget.set(target, []);
  byTarget.get(target).push(entry);
}
for (const [target, entries] of byTarget) {
  const stage = join(work, `in-${target}`);
  mkdirSync(stage, { recursive: true });
  for (const entry of entries) copyFileSync(cachePath(entry), join(stage, `${entry.id}.${entry.ext}`));
  const dest = join(work, `out-${target}`);
  convert(entries.map((entry) => join(stage, `${entry.id}.${entry.ext}`)), target, dest);
  for (const entry of entries) {
    const produced = join(dest, `${entry.id}.${target}`);
    if (!existsSync(produced)) {
      rows.push({ id: `odf-${entry.id}`, from: entry.id, target, ok: false });
      continue;
    }
    const bytes = readFileSync(produced);
    const name = `odf-${entry.id}.${target}`;
    renameSync(produced, join(outDir, name));
    rows.push({ id: `odf-${entry.id}`, from: entry.id, fromSha256: entry.sha256, licence: entry.licence, source: entry.source, path: entry.path, ext: target, bytes: bytes.length, sha256: sha256(bytes), producer: version, method: `soffice --convert-to ${target}`, ok: true });
  }
}

const slides = healthy.filter((e) => e.ext === 'pptx').slice(0, DRAWINGS);
const pdfStage = join(work, 'in-pdf');
mkdirSync(pdfStage, { recursive: true });
for (const entry of slides) copyFileSync(cachePath(entry), join(pdfStage, `${entry.id}.pptx`));
const pdfOut = join(work, 'out-pdf');
convert(slides.map((e) => join(pdfStage, `${e.id}.pptx`)), 'pdf', pdfOut);
const pdfs = slides.map((e) => join(pdfOut, `${e.id}.pdf`)).filter((p) => existsSync(p));
const odgOut = join(work, 'out-odg');
convert(pdfs, 'odg', odgOut, ['--infilter=draw_pdf_import']);
for (const entry of slides) {
  const produced = join(odgOut, `${entry.id}.odg`);
  if (!existsSync(produced)) {
    rows.push({ id: `odg-${entry.id}`, from: entry.id, target: 'odg', ok: false });
    continue;
  }
  const bytes = readFileSync(produced);
  const name = `odg-${entry.id}.odg`;
  renameSync(produced, join(outDir, name));
  rows.push({ id: `odg-${entry.id}`, from: entry.id, fromSha256: entry.sha256, licence: entry.licence, source: entry.source, path: entry.path, ext: 'odg', bytes: bytes.length, sha256: sha256(bytes), producer: version, method: 'soffice --convert-to pdf, then --infilter=draw_pdf_import --convert-to odg', ok: true });
}

rmSync(work, { recursive: true, force: true });
rmSync(profile, { recursive: true, force: true });
const made = rows.filter((r) => r.ok);
writeFileSync(manifestPath, '[\n' + made.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
const failed = rows.filter((r) => !r.ok);
console.log(`fixtures: ${made.length} made, ${failed.length} not converted${failed.length ? ` (${failed.map((r) => r.from).join(', ')})` : ''}`);
console.log(`in ${outDir}; recorded in corpus/reach/manifest.json; ${readdirSync(outDir).length} files on disk`);
