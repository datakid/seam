import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (name.endsWith('.js')) out.push(path);
  }
  return out;
}

test('storage: only the theme choice is stored, and no file content reaches any browser storage', () => {
  const allowed = new Set(['js/theme.js', 'js/theme-init.js']);
  const hits = [];
  for (const file of [...files('js'), 'sw.js']) {
    if (/\b(localStorage|sessionStorage|indexedDB)\b/.test(readFileSync(file, 'utf8')) && !allowed.has(file)) hits.push(file);
  }
  assert.deepEqual(hits, []);
  for (const file of allowed) {
    const text = readFileSync(file, 'utf8');
    const keys = [...text.matchAll(/(?:getItem|setItem)\(([^,)]+)/g)].map((m) => m[1].trim());
    assert.ok(keys.every((k) => k === 'KEY' || k === "'seam-theme'"), `${file}: ${keys.join(', ')}`);
  }
});
