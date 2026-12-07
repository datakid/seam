import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHealthy } from './cfb-compare.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = {
  poi: { repo: 'apache/poi', commit: '47dcff769bb395034dddfd59c4609659b6dbc6a4', licence: 'Apache-2.0' },
  libreoffice: { repo: 'LibreOffice/core', commit: '2e885d0bda9bc4ee9f3bde51905c4a7820b01f06', licence: 'MPL-2.0' }
};

function usage() {
  console.error('usage: node tools/reach/cfb-index.mjs <source>=<checkout>:<reference.jsonl> [...]');
  process.exit(2);
}

const entries = [];
const args = process.argv.slice(2);
if (!args.length) usage();
for (const arg of args) {
  const m = /^(\w+)=([^:]+):(.+)$/.exec(arg);
  if (!m || !SOURCES[m[1]]) usage();
  const [, source, checkout, refFile] = m;
  const meta = SOURCES[source];
  for (const line of readFileSync(refFile, 'utf8').split('\n').filter(Boolean)) {
    const ref = JSON.parse(line);
    const path = ref.file.slice(resolve(checkout).length + 1);
    const bytes = readFileSync(ref.file);
    const healthy = isHealthy(ref);
    entries.push({
      id: `${source}-${path.replace(/^test-data\//, '').replace(/[^A-Za-z0-9._-]/g, '_')}`,
      url: `https://raw.githubusercontent.com/${meta.repo}/${meta.commit}/${path.split('/').map(encodeURIComponent).join('/')}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      licence: meta.licence,
      source,
      path,
      commit: meta.commit,
      ext: path.split('.').pop().toLowerCase(),
      bytes: bytes.length,
      healthy,
      reason: healthy ? null : ref.open ? (ref.strictError || (ref.issues || [])[0] || Object.values(ref.unreadable || {})[0] || 'damaged name') : ref.error
    });
  }
}
entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const ids = new Set();
for (const e of entries) {
  if (ids.has(e.id)) throw new Error(`duplicate id ${e.id}`);
  ids.add(e.id);
}
mkdirSync(join(root, 'corpus', 'reach'), { recursive: true });
writeFileSync(join(root, 'corpus', 'reach', 'cfb.json'), `[\n${entries.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`);
console.log(`${entries.length} entries, ${entries.filter((e) => e.healthy).length} healthy`);
