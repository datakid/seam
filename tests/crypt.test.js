import { test, assert, eq, env, bytesEqual } from './harness.js';
import { docx, xlsx, pptx, randomBytes, pack, docxEntries } from './fixtures.js';
import { deleteDirectory, removeEntry } from './corrupt.js';
import { agileFile, standardFile, customInfo, withInfo, join } from './crypt-fixtures.js';
import { buildCfb, sectorOffset, patternBytes } from './support/reach/cfb-build.mjs';
import { runPipeline } from '../js/core/pipeline.js';
import { readCfb } from '../js/core/cfb/read.js';
import { decryptPackage, DEFAULT_PASSWORD } from '../js/core/crypt/index.js';
import { parseEncryptionInfo } from '../js/core/crypt/info.js';
import { agileBase, agileOpen, agileDecrypt } from '../js/core/crypt/agile.js';
import { standardKey, standardOpen, standardDecrypt } from '../js/core/crypt/standard.js';
import { HASHES } from '../js/core/crypt/sha.js';
import { copy } from '../js/copy.js';

async function run(bytes, password, name = 'Locked.docx') {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer, password }, env);
}

const codes = (result) => result.findings.map((f) => f.code);

let standardCache = null;
const standardOnce = () => {
  if (!standardCache) standardCache = Promise.all([standardFile(docx(), 'Pass-128'), standardFile(docx(), 'Pass-256', { keyBits: 256 })]);
  return standardCache;
};

for (const [hash, keyBits] of [['SHA1', 128], ['SHA256', 192], ['SHA384', 256], ['SHA512', 256]]) {
  test(`crypt: an Agile file (${hash}, AES-${keyBits}) opens with its password and the package inside is checked as usual`, async () => {
    const supported = await crypto.subtle.importKey('raw', new Uint8Array(keyBits / 8), 'AES-CBC', false, ['encrypt']).then(() => true, () => false);
    if (!supported) {
      const file128 = await agileFile(docx(), 'S3cret pass', { hash, keyBits: 128 });
      const info = file128.info;
      const text = new TextDecoder().decode(info.subarray(8)).replace(/keyBits="128"/g, `keyBits="${keyBits}"`);
      const forged = join(info.subarray(0, 8), new TextEncoder().encode(text));
      const refused = await run(withInfo(forged, file128.stream), 'S3cret pass');
      eq(refused.outcome, 'notSupported');
      return;
    }
    const file = await agileFile(docx(), 'S3cret pass', { hash, keyBits });
    const result = await run(file.bytes, 'S3cret pass');
    eq(result.outcome, 'noProblems', codes(result).join(','));
    assert(result.detected.label.includes('Word'), result.detected.label);
    assert(codes(result).includes('ENCRYPTED_OPENED'), 'opened note');
    assert(!result.findings.find((f) => f.code === 'ENCRYPTED_OPENED').data.byDefault, 'not the default password');
    eq(result.output, null);
    assert(!codes(result).includes('ENCRYPTED_INTEGRITY'), 'integrity matches');
  });
}

for (const index of [0, 1]) {
  test(`crypt: a Standard file (AES-${index === 0 ? 128 : 256}) opens with its password`, async () => {
    const file = (await standardOnce())[index];
    const result = await run(file.bytes, index === 0 ? 'Pass-128' : 'Pass-256');
    eq(result.outcome, 'noProblems', codes(result).join(','));
    assert(codes(result).includes('ENCRYPTED_OPENED'), 'opened note');
  });
}

test('crypt: the three document kinds all open after decryption', async () => {
  for (const [name, bytes, label] of [['a.docx', docx(), 'Word'], ['a.xlsx', xlsx(), 'Excel'], ['a.pptx', pptx(), 'PowerPoint']]) {
    const file = await agileFile(bytes, 'pw');
    const result = await run(file.bytes, 'pw', name);
    eq(result.outcome, 'noProblems', `${name} ${codes(result).join(',')}`);
    assert(result.detected.label.includes(label), result.detected.label);
  }
});

test('crypt: a wrong password is refused with a prompt to try again and nothing is produced', async () => {
  const file = await agileFile(docx(), 'right');
  const result = await run(file.bytes, 'wrong');
  eq(result.outcome, 'notSupported');
  eq(result.password, 'wrong');
  eq(result.sentence, copy.encrypted.wrong);
  eq(result.output, null);
  eq(result.detected.kind, 'ENCRYPTED_OOXML');
});

test('crypt: without a password the file asks for one', async () => {
  const file = await agileFile(docx(), 'right');
  const result = await run(file.bytes, undefined);
  eq(result.outcome, 'notSupported');
  eq(result.password, 'needed');
  eq(result.sentence, copy.encrypted.needed);
  const empty = await run(file.bytes, '');
  eq(empty.password, 'needed');
});

test('crypt: a file saved with the default password opens without asking', async () => {
  const file = await agileFile(docx(), DEFAULT_PASSWORD);
  const result = await run(file.bytes, undefined);
  eq(result.outcome, 'noProblems', codes(result).join(','));
  assert(result.findings.find((f) => f.code === 'ENCRYPTED_OPENED').data.byDefault, 'default password noted');
});

test('crypt: a damaged package inside is repaired and the repaired file is not protected, and the report says so', async () => {
  const broken = deleteDirectory(docx());
  const file = await agileFile(broken, 'pw');
  const result = await run(file.bytes, 'pw');
  assert(['repaired', 'partial'].includes(result.outcome), result.outcome);
  assert(result.output, 'output');
  eq(result.output.bytes[0], 0x50);
  eq(result.output.bytes[1], 0x4b);
  assert(codes(result).includes('ENCRYPTED_OPENED'), 'opened');
  assert(codes(result).includes('ENCRYPTED_OUTPUT_OPEN'), 'unprotected output stated');
  assert(result.output.name.endsWith('(repaired).docx'), result.output.name);
  assert(result.verified, 'verified');
});

test('crypt: an xlsx with a missing content types list is rebuilt inside a Standard file', async () => {
  const file = await standardFile(removeEntry(xlsx(), '[Content_Types].xml'), 'pw-std');
  const result = await run(file.bytes, 'pw-std', 'Book.xlsx');
  assert(['repaired', 'partial'].includes(result.outcome), `${result.outcome} ${codes(result).join(',')}`);
  assert(result.output && result.output.name.endsWith('.xlsx'), 'xlsx output');
});

test('crypt: the password is never kept in the result, the findings or the output name', async () => {
  const secret = 'Zx9-unique-secret-Qv7';
  const file = await agileFile(deleteDirectory(docx()), secret);
  const result = await run(file.bytes, secret);
  const text = JSON.stringify({ ...result, output: null, extraOutput: null, inventory: null, preview: null });
  assert(!text.includes(secret), 'password found in the result');
  assert(!JSON.stringify(result.output && result.output.name).includes(secret), 'password in the name');
  const wrong = await run(file.bytes, `${secret}x`);
  assert(!JSON.stringify(wrong).includes(secret), 'password found in the refusal');
});

test('crypt: a kind of protection Seam does not support says so and does not ask for a password', async () => {
  const file = await agileFile(docx(), 'pw');
  const stream = file.stream;
  const rc4 = (await standardOnce())[0].info.slice();
  rc4[4] = 0x04;
  rc4[12] = 0x04;
  for (const info of [customInfo([3, 3]), customInfo([4, 3]), customInfo([5, 7]), rc4]) {
    const result = await run(withInfo(info, stream), 'pw');
    eq(result.outcome, 'notSupported');
    assert(!result.password, 'no prompt');
    eq(result.sentence, copy.encrypted.unsupported);
  }
  const hollow = await run(withInfo(customInfo([4, 2], new Uint8Array(200)), stream), 'pw');
  eq(hollow.sentence, copy.encrypted.damaged);
});

test('crypt: a damaged information stream is explained, not guessed at', async () => {
  const file = await agileFile(docx(), 'pw');
  const stream = file.stream;
  const cases = [
    file.info.slice(0, 5),
    join(file.info.slice(0, 8), new TextEncoder().encode('<encryption><keyData saltSize="x"')),
    join(file.info.slice(0, 8), new TextEncoder().encode('not xml at all')),
    new TextEncoder().encode('').slice(0)
  ];
  for (const info of cases) {
    const result = await run(withInfo(info.length ? info : new Uint8Array(1), stream), 'pw');
    eq(result.outcome, 'notSupported');
    assert(!result.password, 'no prompt');
    assert(result.sentence === copy.encrypted.damaged || result.sentence === copy.encrypted.unsupported, result.sentence);
  }
});

test('crypt: a protected file with the protected content cut off reports what could be read', async () => {
  const file = await agileFile(docx(), 'pw');
  const cut = file.bytes.slice(0, Math.floor(file.bytes.length * 0.8));
  const result = await run(cut, 'pw');
  assert(['partial', 'failed', 'salvaged', 'repaired'].includes(result.outcome), result.outcome);
  assert(codes(result).includes('ENCRYPTED_SHORT') || codes(result).includes('ENCRYPTED_PART_LOST'), codes(result).join(','));
  if (result.output) eq(result.output.bytes[0], 0x50);
});

test('crypt: a damaged sector in the protected content is reported as a failed integrity check and a partial repair', async () => {
  const file = await agileFile(pack([...docxEntries(), ['word/media/p.bin', randomBytes(5, 60000)]]), 'pw');
  const damaged = file.bytes.slice();
  const sids = file.map.entries.get('EncryptedPackage').sids;
  const at = sectorOffset(file.map, sids[Math.floor(sids.length / 2)]);
  for (let i = 0; i < 512; i++) damaged[at + i] = 0;
  const result = await run(damaged, 'pw');
  assert(codes(result).includes('ENCRYPTED_INTEGRITY'), codes(result).join(','));
  assert(['partial', 'failed', 'salvaged'].includes(result.outcome), result.outcome);
});

test('crypt: an intact package whose integrity check fails is returned unprotected as a repair, never as no problems', async () => {
  const file = await agileFile(docx(), 'pw');
  const text = new TextDecoder().decode(file.info.subarray(8));
  const marker = 'encryptedHmacValue="';
  const at = text.indexOf(marker) + marker.length;
  const flipped = text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
  const bytes = withInfo(join(file.info.subarray(0, 8), new TextEncoder().encode(flipped)), file.stream);
  const result = await run(bytes, 'pw');
  eq(result.outcome, 'repaired', codes(result).join(','));
  assert(codes(result).includes('ENCRYPTED_INTEGRITY'), codes(result).join(','));
  assert(codes(result).includes('ENCRYPTED_OUTPUT_OPEN'), 'says the output is not protected');
  eq(result.output.bytes[0], 0x50);
  assert(bytesEqual(result.output.bytes, file.plain), 'the package inside is returned unchanged');
  eq(result.verified, true);
});

test('crypt: holes in the stream are zero filled by whole segment and counted', async () => {
  const plain = randomBytes(9, 40000);
  const file = await agileFile(plain, 'pw');
  const out = await decryptPackage(file.info, { bytes: file.stream, holes: [[8 + 4096 + 10, 8 + 4096 + 20], [8 + 3 * 4096, 8 + 3 * 4096 + 1]] }, 'pw');
  assert(out.ok, out.reason);
  eq(out.lostUnits, 2);
  eq(out.unit, 4096);
  assert(bytesEqual(out.bytes.subarray(0, 4096), plain.subarray(0, 4096)), 'first segment intact');
  assert(out.bytes.subarray(4096, 8192).every((v) => v === 0), 'lost segment zero');
  assert(bytesEqual(out.bytes.subarray(8192, 12288), plain.subarray(8192, 12288)), 'segment between intact');
  assert(out.bytes.subarray(12288, 16384).every((v) => v === 0), 'second lost segment zero');
  assert(bytesEqual(out.bytes.subarray(16384), plain.subarray(16384)), 'rest intact');
  eq(out.integrity, 'unchecked');
});

test('crypt: Standard holes are zero filled by block', async () => {
  const [file] = await standardOnce();
  const plain = file.plain;
  const out = await decryptPackage(file.info, { bytes: file.stream, holes: [[8 + 32, 8 + 33]] }, 'Pass-128');
  assert(out.ok, out.reason);
  eq(out.lostUnits, 1);
  eq(out.unit, 16);
  assert(out.bytes.subarray(32, 48).every((v) => v === 0), 'lost block zero');
  assert(bytesEqual(out.bytes.subarray(0, 32), plain.subarray(0, 32)), 'before');
  assert(bytesEqual(out.bytes.subarray(48), plain.subarray(48)), 'after');
});

test('crypt: a plaintext that is not a multiple of a segment and spans several decryption chunks comes back byte for byte', async () => {
  const plain = randomBytes(31, 9 * 1024 * 1024 + 1234);
  const file = await agileFile(plain, 'pw', { spin: 10 });
  const out = await decryptPackage(file.info, { bytes: file.stream }, 'pw');
  assert(out.ok, out.reason);
  eq(out.bytes.length, plain.length);
  assert(bytesEqual(out.bytes, plain), 'bytes differ');
  eq(out.integrity, 'ok');
});

test('crypt: small decryption chunks give the same bytes as large ones, for Agile and for Standard', async () => {
  const plain = randomBytes(41, 70000);
  const agile = await agileFile(plain, 'pw', { spin: 10 });
  const info = parseEncryptionInfo(agile.info);
  const secret = await agileOpen(info, agileBase(info, 'pw'));
  const cipher = agile.stream.subarray(8);
  const whole = await agileDecrypt(info, secret, cipher);
  for (const chunk of [1, 2, 3, 5]) assert(bytesEqual(await agileDecrypt(info, secret, cipher, null, chunk), whole), `agile chunk ${chunk}`);
  assert(bytesEqual(whole.subarray(0, plain.length), plain), 'agile plain');
  const [std] = await standardOnce();
  const stdInfo = parseEncryptionInfo(std.info);
  const key = await standardOpen(stdInfo, 'Pass-128');
  assert(key, 'standard key');
  const stdCipher = std.stream.subarray(8);
  const stdWhole = await standardDecrypt(key, stdCipher);
  for (const chunk of [16, 48, 1024]) assert(bytesEqual(await standardDecrypt(key, stdCipher, null, chunk), stdWhole), `standard chunk ${chunk}`);
  assert(bytesEqual(stdWhole.subarray(0, std.plain.length), std.plain), 'standard plain');
});

test('crypt: the key derivation agrees with the platform digest for every hash', async () => {
  const salt = randomBytes(5, 16);
  for (const [name, hash] of Object.entries(HASHES)) {
    let own = hash.fn(salt);
    let platform = new Uint8Array(await crypto.subtle.digest(hash.subtle, salt));
    for (let i = 0; i < 40; i++) {
      const next = new Uint8Array(4 + own.length);
      new DataView(next.buffer).setUint32(0, i, true);
      next.set(own, 4);
      own = hash.fn(next);
      const other = new Uint8Array(4 + platform.length);
      new DataView(other.buffer).setUint32(0, i, true);
      other.set(platform, 4);
      platform = new Uint8Array(await crypto.subtle.digest(hash.subtle, other));
    }
    assert(bytesEqual(own, platform), name);
  }
});

test('crypt: a protected file inside a protected file is not opened a second time', async () => {
  const inner = await agileFile(docx(), 'inner');
  const outer = await agileFile(inner.bytes, 'outer');
  const result = await run(outer.bytes, 'outer');
  eq(result.outcome, 'notSupported');
  eq(result.sentence, copy.encrypted.unsupported);
});

test('crypt: a file with the information stream missing is explained as damaged', async () => {
  const stream = patternBytes(5000, 3);
  const bytes = buildCfb([{ path: 'EncryptedPackage', data: stream }]).bytes;
  const result = await run(bytes, 'pw');
  eq(result.outcome, 'notSupported');
  eq(result.sentence, copy.encrypted.damaged);
});

test('crypt: a file with the protected content missing is explained', async () => {
  const file = await agileFile(docx(), 'pw');
  const bytes = buildCfb([{ path: 'EncryptionInfo', data: file.info }, { path: 'EncryptedPackage', data: new Uint8Array(4) }]).bytes;
  const result = await run(bytes, 'pw');
  eq(result.outcome, 'notSupported');
  assert(result.sentence === copy.encrypted.missing || result.sentence === copy.encrypted.damaged, result.sentence);
});
