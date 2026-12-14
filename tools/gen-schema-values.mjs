import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { buildValues, valuesText } from './lib/schema-values-build.mjs';
import { parseRangeConstraints, parseLeafTexts } from './lib/schema-constraints.mjs';

const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
}

const sdk = option('sdk', null);
if (!sdk) {
  console.error('usage: node tools/gen-schema-values.mjs --sdk <Open-XML-SDK checkout> [--constraints <Open-XML-SDK checkout of the judge version>] [--out <file.js|file.json>] [--commit <sha>] [--drop <uri fragment,...>]');
  process.exit(2);
}
const out = resolve(option('out', 'js/core/data/schema-values.js'));
const commit = commitOf(sdk, option('commit', ''));
const drops = option('drop', 'urn:schemas-microsoft-com:').split(',').filter(Boolean);
function commitOf(checkout, given) {
  if (given) return given;
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

const dir = join(sdk, 'data', 'schemas');
const schemaNames = readdirSync(dir)
  .filter((name) => name.endsWith('.json'))
  .sort();
const schemas = schemaNames.map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')));
const constraintsRoot = option('constraints', null);
let constraints = [];
let leaves = [];
let constraintsCommit = null;
if (constraintsRoot) {
  const generated = join(constraintsRoot, 'generated', 'DocumentFormat.OpenXml', 'DocumentFormat.OpenXml.Generator', 'DocumentFormat.OpenXml.Generator.OpenXmlGenerator');
  const parsed = parseRangeConstraints(generated);
  constraints = schemaNames.map((name) => parsed.byFile.get(name.replace(/\.json$/, '')) || new Map());
  const parsedLeaves = parseLeafTexts(generated);
  leaves = schemaNames.map((name) => parsedLeaves.get(name.replace(/\.json$/, '')) || new Map());
  constraintsCommit = commitOf(constraintsRoot, option('constraints-commit', ''));
}
const namespaces = JSON.parse(readFileSync(join(sdk, 'data', 'namespaces.json'), 'utf8'));
const { table, stats } = buildValues({
  schemas,
  namespaces,
  source: constraintsCommit ? { repo: 'dotnet/Open-XML-SDK', commit, constraints: constraintsCommit, licence: 'MIT' } : { repo: 'dotnet/Open-XML-SDK', commit, licence: 'MIT' },
  constraints,
  leaves,
  dropNamespace: (ns) => drops.some((fragment) => ns.includes(fragment))
});
const text = valuesText(table, out);
writeFileSync(out, text);
console.log(`${stats.elements} elements, ${stats.attributes} attributes, ${stats.contexts} contexts, ${stats.texts} text rules, ${stats.specs} value rules, ${stats.enums} enumerations, ${stats.patterns} patterns, ${text.length} bytes`);
if (stats.problems.length > 0) console.log(`problems: ${stats.problems.slice(0, 8).join('; ')}${stats.problems.length > 8 ? ` and ${stats.problems.length - 8} more` : ''}`);
