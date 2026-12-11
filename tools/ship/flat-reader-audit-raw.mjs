import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { damage, caseSeed } from '../damage.mjs';

const [dir, out] = [resolve(process.argv[2]), resolve(process.argv[3])];
const scored = JSON.parse(readFileSync(join(out, 'scored.json'), 'utf8'));
mkdirSync(join(out, 'raw'), { recursive: true });
const decoder = new TextDecoder('utf-8');
const entities = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'" };
let written = 0;
for (const row of scored) {
  if (!('recall' in row) || row.recall >= 0.999) continue;
  const [source, kind, index] = [row.source, row.kind, Number(row.id.split('__').pop())];
  const bytes = new Uint8Array(readFileSync(join(dir, source)));
  const hit = damage(bytes, kind, caseSeed(source, kind, index));
  const text = decoder.decode(hit.bytes).replace(/<office:binary-data>[\s\S]*?<\/office:binary-data>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&(?:lt|gt|amp|quot|apos);/g, (m) => entities[m]);
  writeFileSync(join(out, 'raw', `${row.id}.txt`), text);
  written++;
}
console.log(`${written} raw texts written`);
