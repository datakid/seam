import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(path, out);
    else if (entry.name.endsWith('.js')) out.push(path);
  }
  return out;
}

test('every module under js/ is covered by the checks below', () => {
  assert.ok(walk('js').length >= 45);
});

test('no app module imports tools, node_modules, corpus, results or ci', () => {
  for (const path of walk('js')) {
    const source = readFileSync(join(root, path), 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
      assert.ok(!/(^|\/)(tools|node_modules|corpus|results|ci)(\/|$)/.test(match[1]), `${path} imports ${match[1]}`);
    }
  }
});

test('every module under js/ is a self-contained module of the app', () => {
  for (const path of walk('js')) {
    const source = readFileSync(join(root, path), 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"](https?:[^'"]+)['"]/g)) assert.fail(`${path} imports ${match[1]}`);
  }
});
