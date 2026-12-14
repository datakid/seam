import { createRequire } from 'node:module';
import { root } from './fetch.mjs';
import { launch } from '../browser.mjs';
import { serve } from '../serve.mjs';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { docx } from '../../tests/fixtures.js';
import { deleteDirectory } from '../../tests/corrupt.js';
let axePath;
try {
  axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
} catch {
  console.error('axe-core is not installed: run npm i --no-save axe-core');
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), 'axe-'));
const file = join(dir, 'Letter.docx');
writeFileSync(file, deleteDirectory(docx()));
const server = await serve({ root });
const summarize = (r) => r.violations.map((v) => `${v.id} [${v.impact}] x${v.nodes.length}: ${v.help} :: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
async function audit(page, label) {
  await page.addScriptTag({ path: axePath });
  const r = await page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  console.log(`== ${label}: ${r.violations.length} violation(s), ${r.passes.length} passes, ${r.incomplete.length} need review`);
  for (const line of summarize(r)) console.log('  ' + line);
  for (const i of r.incomplete.slice(0, 4)) console.log('  review: ' + i.id + ' x' + i.nodes.length);
}
const scenario = process.argv[2];
const browser = await launch('chromium');
for (const scheme of scenario === 'dark' ? ['dark'] : scenario === 'phone' ? [] : ['light']) {
  const context = await browser.newContext({ bypassCSP: true, colorScheme: scheme, viewport: { width: 1100, height: 800 } });
  const page = await context.newPage();
  await page.goto(`${server.url}/index.html`);
  await page.waitForFunction(() => document.getElementById('drop-label') && document.getElementById('drop-label').textContent !== '', null, { timeout: 15000 });
  await audit(page, `${scheme} start screen`);
  await page.setInputFiles('#file-input', file);
  await page.waitForFunction(() => { const b = document.querySelector('#list .item .badge'); return b && !/Queued|Checking|Identifying|Reading archive|Verifying|Building copy/.test(b.textContent); }, null, { timeout: 30000 });
  await audit(page, `${scheme} result screen`);
  await context.close();
}
if (scenario === 'phone') {
const phone = await browser.newContext({ bypassCSP: true, viewport: { width: 375, height: 700 }, colorScheme: 'light' });
const p2 = await phone.newPage();
await p2.goto(`${server.url}/index.html`);
await p2.waitForFunction(() => document.getElementById('drop-label') && document.getElementById('drop-label').textContent !== '', null, { timeout: 15000 });
await p2.setInputFiles('#file-input', file);
await p2.waitForFunction(() => { const b = document.querySelector('#list .item .badge'); return b && !/Queued|Checking|Identifying|Reading archive|Verifying|Building copy/.test(b.textContent); }, null, { timeout: 30000 });
await audit(p2, 'phone width result screen');
const overflow = await p2.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
console.log('horizontal scroll at 375 px:', overflow);
}
await browser.close(); await server.close(); process.exit(0);
