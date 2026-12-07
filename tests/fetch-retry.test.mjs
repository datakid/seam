import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRetry } from '../tools/fetch-retry.mjs';

function stub(script) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    const step = script[Math.min(calls++, script.length - 1)];
    if (step instanceof Error) throw step;
    return { ok: step < 400, status: step };
  };
  return { restore: () => (globalThis.fetch = real), calls: () => calls };
}

test('fetchRetry: a reset connection is tried again and the next answer is returned', async () => {
  const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  const net = stub([reset, reset, 200]);
  try {
    const response = await fetchRetry('https://example.test/a', 5, 1);
    assert.equal(response.status, 200);
    assert.equal(net.calls(), 3);
  } finally {
    net.restore();
  }
});

test('fetchRetry: a server error is tried again, a missing file is not', async () => {
  const flaky = stub([503, 200]);
  try {
    assert.equal((await fetchRetry('https://example.test/b', 5, 1)).status, 200);
    assert.equal(flaky.calls(), 2);
  } finally {
    flaky.restore();
  }
  const missing = stub([404]);
  try {
    assert.equal((await fetchRetry('https://example.test/c', 5, 1)).status, 404);
    assert.equal(missing.calls(), 1);
  } finally {
    missing.restore();
  }
});

test('fetchRetry: when every attempt fails the last error is thrown', async () => {
  const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  const net = stub([reset]);
  try {
    await assert.rejects(fetchRetry('https://example.test/d', 3, 1), /ECONNRESET/);
    assert.equal(net.calls(), 3);
  } finally {
    net.restore();
  }
});
