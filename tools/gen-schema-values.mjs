import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { buildValues, valuesText } from './lib/schema-values-build.mjs';

const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
}

const sdk = option('sdk', null);
if (!sdk) {
  console.error('usage: node tools/gen-schema-values.mjs --sdk <Open-XML-SDK checkout> [--out <file.js|file.json>] [--commit <sha>] [--drop <uri fragment,...>]');
  process.exit(2);
}
const out = resolve(option('out', 'js/core/data/schema-values.js'));
let commit = option('commit', '');
if (!commit) {
  try {
    commit = execFileSync('git', ['-C', sdk, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    commit = 'unknown';
  }
}
const drops = option('drop', 'urn:schemas-microsoft-com:').split(',').filter(Boolean);
const dir = join(sdk, 'data', 'schemas');
const schemas = readdirSync(dir)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')));
const namespaces = JSON.parse(readFileSync(join(sdk, 'data', 'namespaces.json'), 'utf8'));
const { table, stats } = buildValues({
  schemas,
  namespaces,
  source: { repo: 'dotnet/Open-XML-SDK', commit, licence: 'MIT' },
  dropNamespace: (ns) => drops.some((fragment) => ns.includes(fragment))
});
const text = valuesText(table, out);
writeFileSync(out, text);
console.log(`${stats.elements} elements, ${stats.attributes} attributes, ${stats.specs} value rules, ${stats.enums} enumerations, ${stats.patterns} patterns, ${text.length} bytes`);
if (stats.problems.length > 0) console.log(`problems: ${stats.problems.slice(0, 8).join('; ')}${stats.problems.length > 8 ? ` and ${stats.problems.length - 8} more` : ''}`);
