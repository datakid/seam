import test from 'node:test';
import assert from 'node:assert/strict';
import { descendants } from '../js/core/xml-repair.js';

function el(name, children = []) {
  const node = { type: 'el', name, attrs: [], children, parent: null };
  for (const child of children) child.parent = node;
  return node;
}

const text = (raw) => ({ type: 'text', raw, parent: null });

function reference(node, local, out = []) {
  for (const child of node.children) {
    if (child.type !== 'el') continue;
    if (local === undefined || child.name.split(':').pop() === local) out.push(child);
    reference(child, local, out);
  }
  return out;
}

test('descendants: document order, local-name filter and non-element children match the recursive definition', () => {
  const tree = el('w:body', [
    el('w:p', [el('w:r', [el('w:t', [text('a')])]), text(' '), el('w:r', [el('w:t', [text('b')]), el('w:br')])]),
    el('w:tbl', [el('w:tr', [el('w:tc', [el('w:p', [el('w:r')])])])]),
    el('w:p')
  ]);
  for (const local of [undefined, 'p', 'r', 't', 'br', 'tc', 'missing']) {
    assert.deepEqual(descendants(tree, local), reference(tree, local), `local ${local}`);
  }
  assert.equal(descendants(tree, 'p').length, 3);
});

test('descendants: a node with no element children gives nothing, and an out array is appended to', () => {
  assert.deepEqual(descendants(el('w:p', [text('x')])), []);
  const seed = [el('seed')];
  const out = descendants(el('a', [el('b')]), undefined, seed);
  assert.equal(out, seed);
  assert.equal(out.length, 2);
});

test('descendants: a tree 200,000 levels deep does not overflow the stack', () => {
  let inner = el('w:t');
  for (let i = 0; i < 200000; i++) inner = el('w:p', [inner]);
  const root = el('w:body', [inner]);
  assert.equal(descendants(root, 't').length, 1);
  assert.equal(descendants(root, 'p').length, 200000);
});
