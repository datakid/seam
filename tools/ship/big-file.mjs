import { execFileSync } from 'node:child_process';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { randomFillSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from '../../vendor/fflate.module.js';
import { launch } from '../browser.mjs';
import { serve } from '../serve.mjs';
import { root, arg } from './fetch.mjs';

const one = process.argv.indexOf('--one');
if (one > 0) {
  const file = process.argv[one + 1];
  const server = await serve({ root });
  const browser = await launch('chromium');
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${server.url}/index.html`);
  await page.waitForFunction(() => document.getElementById('drop-label') && document.getElementById('drop-label').textContent !== '', null, { timeout: 15000 });
  const rss = () => {
    try {
      return Number(execSync("ps -eo rss,args | grep -i -E 'chrom|headless' | grep -v grep | awk '{s+=$1} END {print s+0}'").toString().trim()) * 1024;
    } catch {
      return 0;
    }
  };
  let peak = 0;
  const poll = setInterval(() => { peak = Math.max(peak, rss()); }, 200);
  const started = Date.now();
  await page.setInputFiles('#file-input', file);
  let label;
  try {
    await page.waitForFunction(() => { const b = document.querySelector('#list .item .badge'); return b && !/Queued|Checking|Repairing|Working|Identifying|Reading archive|Verifying|Building copy/.test(b.textContent); }, null, { timeout: 240000 });
    label = await page.evaluate(() => document.querySelector('#list .item .badge').textContent);
  } catch {
    label = 'no answer in 240 s';
  }
  clearInterval(poll);
  console.log(JSON.stringify({ file: basename(file), label, seconds: Number(((Date.now() - started) / 1000).toFixed(1)), peakBrowserMB: Math.round(peak / 1048576) }));
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
  process.exit(0);
}

const megabytes = Number(arg('mb', 190));
const dir = mkdtempSync(join(tmpdir(), 'seam-big-'));
const encode = (s) => new TextEncoder().encode(s);
const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
let body = '';
for (let i = 0; i < 2000; i++) body += `<w:p><w:r><w:t>Paragraph ${i} of the large test document.</w:t></w:r></w:p>`;
const document = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
const media = new Uint8Array(megabytes * 1024 * 1024);
for (let o = 0; o < media.length; o += 65536) randomFillSync(media.subarray(o, Math.min(o + 65536, media.length)));
const zip = zipSync({ '[Content_Types].xml': encode(types), '_rels/.rels': encode(rels), 'word/document.xml': encode(document), 'word/media/big.bin': media }, { level: 0 });
const flipped = zip.slice();
flipped[Math.floor(flipped.length * 0.5)] ^= 0xff;
flipped[Math.floor(flipped.length * 0.25)] ^= 0x10;
const files = [['intact.docx', zip], ['truncated.docx', zip.subarray(0, Math.floor(zip.length * 0.6))], ['bitflip.docx', flipped]];
for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
for (const [name] of files) {
  const out = execFileSync('node', [fileURLToPath(import.meta.url), '--one', join(dir, name)], { encoding: 'utf8', maxBuffer: 1 << 24 });
  console.log(out.trim().split('\n').pop());
}
