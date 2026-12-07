import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agileFile, standardFile } from './crypt-fixtures.js';
import { decryptPackage } from '../js/core/crypt/index.js';

const plain = Uint8Array.from({ length: 9000 }, (_, i) => (i * 31 + 7) & 255);

for (const hash of ['SHA1', 'SHA256', 'SHA384', 'SHA512']) {
  for (const keyBits of [128, 192, 256]) {
    test(`Agile ${hash} with a ${keyBits}-bit key decrypts to the original bytes and passes the integrity check`, async () => {
      const file = await agileFile(plain, 'Pässword 1', { hash, keyBits, spin: 25 });
      const out = await decryptPackage(file.info, { bytes: file.stream, holes: [] }, 'Pässword 1');
      assert.equal(out.ok, true, out.reason);
      assert.deepEqual(out.bytes, plain);
      assert.equal(out.integrity, 'ok');
      const wrong = await decryptPackage(file.info, { bytes: file.stream, holes: [] }, 'Pässword 2');
      assert.equal(wrong.ok, false);
      assert.equal(wrong.reason, 'wrongPassword');
    });
  }
}

test('Standard with a 192-bit key decrypts to the original bytes', async () => {
  const file = await standardFile(plain, 'tika', { keyBits: 192 });
  const out = await decryptPackage(file.info, { bytes: file.stream, holes: [] }, 'tika');
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual(out.bytes, plain);
  const wrong = await decryptPackage(file.info, { bytes: file.stream, holes: [] }, 'Tika');
  assert.equal(wrong.reason, 'wrongPassword');
});
