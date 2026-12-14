import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
  const engine = arg('browser', 'chromium');
  const browser = await launch(engine);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${server.url}/index.html`);
  await page.waitForFunction(() => document.getElementById('drop-label') && document.getElementById('drop-label').textContent !== '', null, { timeout: 15000 });
  const rss = () => {
    try {
      const pattern = engine === 'firefox' ? 'firefox' : engine === 'webkit' ? 'webkit|pw_run|minibrowser' : 'chrom|headless';
      return Number(execSync(`ps -eo rss,args | grep -i -E '${pattern}' | grep -v grep | awk '{s+=$1} END {print s+0}'`).toString().trim()) * 1024;
    } catch {
      return 0;
    }
  };
  let peak = 0;
  let heap = 0;
  const poll = setInterval(() => {
    peak = Math.max(peak, rss());
    page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0)).then((v) => { heap = Math.max(heap, v); }).catch(() => {});
  }, 250);
  const started = Date.now();
  await page.setInputFiles('#file-input', file);
  let label;
  let detail = '';
  try {
    await page.waitForFunction(() => { const b = document.querySelector('#list .item .badge'); return b && !/Queued|Checking|Repairing|Working|Identifying|Reading archive|Verifying|Building copy/.test(b.textContent); }, null, { timeout: 270000 });
    label = await page.evaluate(() => document.querySelector('#list .item .badge').textContent);
    detail = await page.evaluate(() => document.querySelector('#list .item').textContent.replace(/\s+/g, ' ').slice(0, 230));
  } catch {
    label = 'no answer in 270 s';
  }
  const crashed = page.isClosed();
  clearInterval(poll);
  console.log(JSON.stringify({ browser: engine, file: basename(file), label, detail, seconds: Number(((Date.now() - started) / 1000).toFixed(1)), peakBrowserMB: Math.round(peak / 1048576), pageHeapMB: Math.round(heap / 1048576), crashed }));
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
  process.exit(0);
}

const mib = Number(arg('mib', 20));
const family = arg('family', 'docx');
const kinds = arg('kinds', 'intact,truncated').split(',');
const dir = mkdtempSync(join(tmpdir(), 'seam-part-'));
const encode = (s) => new TextEncoder().encode(s);
const target = mib * 1024 * 1024;
const files = [];
if (family === 'docx') {
  const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  const head = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
  const paragraph = '<w:p><w:r><w:t>Paragraph of the large test document with some more words to make it longer.</w:t></w:r></w:p>';
  const count = Math.floor((target - head.length - 40) / paragraph.length);
  const xml = `${head}${paragraph.repeat(count)}</w:body></w:document>`;
  const zip = zipSync({ '[Content_Types].xml': encode(types), '_rels/.rels': encode(rels), 'word/document.xml': encode(xml) }, { level: 1 });
  for (const kind of kinds) {
    if (kind === 'intact') files.push([`intact-${mib}.docx`, zip]);
    if (kind === 'truncated') files.push([`truncated-${mib}.docx`, zip.subarray(0, Math.floor(zip.length * 0.9))]);
    if (kind === 'nocontenttypes') files.push([`nocontenttypes-${mib}.docx`, zipSync({ '_rels/.rels': encode(rels), 'word/document.xml': encode(xml) }, { level: 1 })]);
  }
} else {
  const head = '<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text>';
  const paragraph = '<text:p>Paragraph of the large flat test document with some more words to make it longer.</text:p>';
  const count = Math.floor((target - head.length - 40) / paragraph.length);
  const xml = `${head}${paragraph.repeat(count)}</office:text></office:body></office:document>`;
  const bytes = encode(xml);
  for (const kind of kinds) {
    if (kind === 'intact') files.push([`intact-${mib}.fodt`, bytes]);
    if (kind === 'truncated') files.push([`truncated-${mib}.fodt`, bytes.subarray(0, Math.floor(bytes.length * 0.9))]);
  }
}
for (const [name, bytes] of files) {
  writeFileSync(join(dir, name), bytes);
  const out = execFileSync('node', [fileURLToPath(import.meta.url), '--one', join(dir, name), `--browser=${arg('browser', 'chromium')}`], { encoding: 'utf8', maxBuffer: 1 << 24 });
  console.log(out.trim().split('\n').pop());
}
