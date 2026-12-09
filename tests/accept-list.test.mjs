import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORMATS } from '../js/core/data/parts.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const accepted = new Set(html.match(/id="file-input"[^>]*accept="([^"]*)"/)[1].split(',').map((x) => x.trim().replace(/^\./, '')));

test('the file picker offers every OOXML extension the core recognizes', () => {
  const missing = FORMATS.map((f) => f.key).filter((key) => !accepted.has(key));
  assert.deepEqual(missing, []);
});
