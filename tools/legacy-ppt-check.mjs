import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCfb } from '../js/core/cfb/read.js';
import { readPpt } from '../js/core/legacy/ppt.js';
import { buildPptx } from '../js/core/legacy/pptx.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'legacy');
const SHA = '52401ba0d834014c098a60873f24022ee401df3f';
const BASE = `https://raw.githubusercontent.com/apache/poi/${SHA}/test-data/slideshow/`;

const FILES = (process.env.PPT_FILES || 'basic_test_ppt_file.ppt,next_test_ppt_file.ppt,bullets.ppt,with_textbox.ppt,incorrect_slide_order.ppt,text_shapes.ppt,empty.ppt,slide_master.ppt,headers_footers.ppt,WithComments.ppt,49648.ppt,52599.ppt,bug46441.ppt,41071.ppt,42485.ppt,Single_Coloured_Page.ppt,Password_Protected-hello.ppt').split(',');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fetchFile(name) {
  mkdirSync(cacheDir, { recursive: true });
  const path = join(cacheDir, name);
  if (existsSync(path)) return new Uint8Array(readFileSync(path));
  const response = await fetch(BASE + encodeURIComponent(name));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  writeFileSync(path, bytes);
  return bytes;
}

function bruteTexts(bytes) {
  const out = [];
  const latin = new TextDecoder('windows-1252');
  const wide = new TextDecoder('utf-16le');
  for (let p = 0; p + 8 <= bytes.length; p++) {
    const type = bytes[p + 2] | (bytes[p + 3] << 8);
    if ((bytes[p] & 0xf) !== 0 || (type !== 4000 && type !== 4008)) continue;
    const length = (bytes[p + 4] | (bytes[p + 5] << 8) | (bytes[p + 6] << 16) | (bytes[p + 7] << 24)) >>> 0;
    if (length === 0 || p + 8 + length > bytes.length) continue;
    const slice = bytes.subarray(p + 8, p + 8 + length);
    out.push(type === 4000 ? wide.decode(slice.subarray(0, slice.length - (slice.length % 2))) : latin.decode(slice));
  }
  return out;
}

const rows = [];
let failed = 0;
for (const name of FILES) {
  let bytes;
  try {
    bytes = await fetchFile(name);
  } catch (error) {
    console.log(`${name}: fetch failed ${error.message}`);
    failed++;
    continue;
  }
  const cfb = readCfb(bytes);
  const stream = cfb.ok ? cfb.read('PowerPoint Document') : null;
  if (!stream) {
    console.log(`${name}: no PowerPoint Document stream (${cfb.findings.map((f) => f.code).join(',') || 'no findings'})`);
    failed++;
    continue;
  }
  const started = Date.now();
  const result = readPpt(stream);
  const ms = Date.now() - started;
  const built = buildPptx(result.slides);
  const used = new Set(result.slides.flatMap((slide) => [slide.title, ...slide.paragraphs]).filter(Boolean));
  const brute = bruteTexts(stream.bytes).flatMap((text) => text.replace(/\r\n/g, '\r').split('\r')).filter((line) => line !== '');
  const missing = brute.filter((line) => !used.has(line));
  rows.push({ name, slides: result.slides.length, lines: used.size, brute: brute.length, missing: missing.length, findings: result.findings.map((f) => f.code).join(',') || '-', ms, size: built.length, sample: missing.slice(0, 3) });
}
for (const row of rows) console.log(`${row.name.padEnd(42)} slides ${String(row.slides).padStart(2)} lines ${String(row.lines).padStart(3)} brute ${String(row.brute).padStart(3)} notInSlides ${String(row.missing).padStart(3)} ${row.ms}ms findings ${row.findings}${row.sample.length ? ` | e.g. ${JSON.stringify(row.sample)}` : ''}`);
process.exit(failed > 0 ? 1 : 0);
