import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha1, sha256, sha384, sha512 } from '../js/core/crypt/sha.js';

const ALGORITHMS = [['sha1', sha1], ['sha256', sha256], ['sha384', sha384], ['sha512', sha512]];

function bytesOf(length, seed) {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}

const expected = (name, data) => new Uint8Array(createHash(name).update(data).digest());

for (const [name, fn] of ALGORITHMS) {
  test(`${name} matches node:crypto for every length from 0 to 600`, () => {
    for (let length = 0; length <= 600; length++) {
      const data = bytesOf(length, length + 1);
      assert.deepEqual(fn(data), expected(name, data), `length ${length}`);
    }
  });

  test(`${name} matches node:crypto on a large input and on all-ones bytes`, () => {
    const large = bytesOf(1 << 20, 99);
    assert.deepEqual(fn(large), expected(name, large));
    const ones = new Uint8Array(4097).fill(0xff);
    assert.deepEqual(fn(ones), expected(name, ones));
  });

  test(`${name} does not modify its input and returns a fresh array`, () => {
    const data = bytesOf(130, 7);
    const copy = data.slice();
    const out = fn(data);
    assert.deepEqual(data, copy);
    assert.notEqual(out.buffer, data.buffer);
  });
}

test('the known short vectors hold', () => {
  const hex = (bytes) => Buffer.from(bytes).toString('hex');
  const abc = new TextEncoder().encode('abc');
  assert.equal(hex(sha1(abc)), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(hex(sha256(abc)), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hex(sha384(abc)), 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7');
  assert.equal(hex(sha512(abc)), 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f');
});
