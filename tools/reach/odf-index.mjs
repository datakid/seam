import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = {
  libreoffice: { repo: 'LibreOffice/core', commit: '2e885d0bda9bc4ee9f3bde51905c4a7820b01f06', licence: 'MPL-2.0' }
};

function usage() {
  console.error('usage: node tools/reach/odf-index.mjs <source>=<checkout>:<odf-reference.jsonl>:<odf-conform.jsonl> [...]');
  process.exit(2);
}

function reasonOf(ref, issues, size) {
  if (size === 0) return 'empty file';
  if (ref.load && issues.length) return `LibreOffice loads it; package issues: ${issues.join(', ')}`;
  if (ref.load) return null;
  if (ref.encrypted) return 'encrypted';
  if (ref.crash) return `crash: ${ref.crash}`;
  if (ref.requests && ref.requests.length) return ref.requests[0].message || ref.requests[0].type;
  return ref.error || 'not loaded';
}

const entries = [];
const args = process.argv.slice(2);
if (!args.length) usage();
for (const arg of args) {
  const m = /^(\w+)=([^:]+):([^:]+):(.+)$/.exec(arg);
  if (!m || !SOURCES[m[1]]) usage();
  const [, source, checkout, refFile, conformFile] = m;
  const meta = SOURCES[source];
  const conform = new Map(readFileSync(conformFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.file, r.issues]));
  for (const line of readFileSync(refFile, 'utf8').split('\n').filter(Boolean)) {
    const ref = JSON.parse(line);
    const path = ref.file.slice(resolve(checkout).length + 1);
    const bytes = readFileSync(ref.file);
    entries.push({
      id: `${source}-${path.replace(/[^A-Za-z0-9._-]/g, '_')}`,
      url: `https://raw.githubusercontent.com/${meta.repo}/${meta.commit}/${path.split('/').map(encodeURIComponent).join('/')}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      licence: meta.licence,
      source,
      path,
      commit: meta.commit,
      ext: path.split('.').pop().toLowerCase(),
      bytes: bytes.length,
      healthy: ref.load === true && bytes.length > 0 && (conform.get(ref.file) || ['not checked']).length === 0,
      reason: reasonOf(ref, conform.get(ref.file) || ['not checked'], bytes.length)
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
writeFileSync(join(root, 'corpus', 'reach', 'odf.json'), `[\n${entries.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`);
console.log(`${entries.length} entries, ${entries.filter((e) => e.healthy).length} healthy`);
