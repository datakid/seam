import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../js/core/pipeline.js';
import { readCfb } from '../js/core/cfb/read.js';
import { decryptPackage } from '../js/core/crypt/index.js';
import { damage, KINDS, caseSeed } from './damage.mjs';
import { fetchRetry } from './fetch-retry.mjs';

const { SaxesParser } = createRequire(import.meta.url)('saxes');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'corpus', 'cache', 'crypt');
const SHA = '52401ba0d834014c098a60873f24022ee401df3f';
const BASE = `https://raw.githubusercontent.com/apache/poi/${SHA}/`;

const FILES = [
  ['test-data/poifs/protected_agile.docx', '39ae9e6928ad91fa82a54d1aeac665337801ff73071bdfebd0e10d533e4b3cd9', 'VelvetSweatshop', 'df43c98abaeb4104c4bcc92174e59a7dd1d14e8df5cb8820a31a963fbb8e0427', 'agile', 'ok'],
  ['test-data/poifs/protect.xlsx', 'b0b9fc98374334f39f3ebde005894ae9be69bbaed11788b54ae1dafb954e980d', 'VelvetSweatshop', 'd0cb0996f2dad255e9fe914675419286f049cbd933dd70f51074ed4f32aba42e', 'standard', 'unchecked'],
  ['test-data/poifs/extenxls_pwd123.xlsx', '24d908d34dd5248de420962ff88ff46fe1f5b6800ed1e00b88b04e98b4b390a4', 'pwd123', '6594baa21ca6745586fbc6a42aaf67e493d98603eeca8fae7b40abbc22cb8e5c', 'standard', 'unchecked'],
  ['test-data/poifs/60320-protected.xlsx', 'deed30663d59c44ea36728f81c8428ed5ff85373b30f4e4c92974d0f8b3e5329', 'Test001!!', '8ef5a3932a63ce7065114e38563535651d83bd398888a94bbce208f30ef26afc', 'agile', 'ok'],
  ['test-data/spreadsheet/58616.xlsx', '32613e96db73590cb63c9194e5b1190ba7eb4552f4638afecd584dfd5931988f', 'VelvetSweatshop', '2f5bc342ad84b8c49f53f1417d541f336cdf398e49c7d6725602108573cf560b', 'standard', 'unchecked'],
  ['test-data/document/bug53475-password-is-pass.docx', 'c182f7825ae588fe1c28497588d1bded635a5bef7eb7370fd1c589233a6471d5', 'pass', '8c9e00cbff38ca95b1f1fb2927a18d3de2087e64410f48759239cde34c1d0566', 'agile', 'ok'],
  ['test-data/document/bug53475-password-is-solrcell.docx', 'cde5752f65238b42fefeaa28c0a10ef3b75bd6232cd6427b3920113c91c5909d', 'solrcell', '2ff6f70927616e8e39d81ffddc17ad5980827a0e8f26034d394ea3326287e123', 'standard', 'unchecked'],
  ['test-data/spreadsheet/protected_passtika.xlsx', 'e58713895915de62efead6d99018245cc5490cddd2493c84508b4a67fb001581', 'tika', '2bf260af678ac1b93b5dc618e0892aff98062f4566b3b6f5f3c9cba4e02b8d68', 'standard', 'unchecked'],
  ['test-data/spreadsheet/protected_passtika.xlsb', '316aafa78433238ea38ecd39be718f3b64a81f54f95fa942a1038104ead99c5e', 'tika', 'abed0581098be94d23d596cc50aa67043f911d749edb9290348f5fc8eb1e1c03', 'agile', 'ok']
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function wellFormed(text) {
  const parser = new SaxesParser({ xmlns: true });
  let ok = true;
  parser.on('error', () => { ok = false; });
  try { parser.write(text).close(); } catch { ok = false; }
  return ok;
}

const env = { isWellFormed: async (text) => wellFormed(text), progress: () => {} };
const failures = [];
const fail = (where, what) => failures.push(`${where}: ${what}`);

async function fetchFile(path, hash) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const target = join(cacheDir, name);
  if (existsSync(target) && sha256(readFileSync(target)) === hash) return new Uint8Array(readFileSync(target));
  const response = await fetchRetry(BASE + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== hash) throw new Error(`${path}: sha256 differs from the pinned value`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(target, bytes);
  return bytes;
}

async function run(name, bytes, password) {
  const copy = bytes.slice();
  return runPipeline({ name, size: copy.length, buffer: copy.buffer, password }, env);
}

async function plainOf(bytes, password) {
  const cfb = readCfb(bytes);
  const info = cfb.ok ? cfb.find('EncryptionInfo') : null;
  const stream = cfb.ok ? cfb.find('EncryptedPackage') : null;
  if (!info || !stream) return null;
  const opened = await decryptPackage(cfb.read(info).bytes, cfb.read(stream), password);
  return opened.ok ? opened : null;
}

const quiet = (result) => JSON.stringify({ ...result, output: null, extraOutput: null, inventory: null, preview: null, offers: null });
const counts = { files: 0, lab: 0, labOutputs: 0, wrong: 0 };
const outcomes = {};

for (const [path, hash, password, plainHash, flavour, integrity] of FILES) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const bytes = await fetchFile(path, hash);
  counts.files++;

  const opened = await plainOf(bytes, password);
  if (!opened) {
    fail(name, 'did not decrypt with its password');
    continue;
  }
  if (sha256(opened.bytes) !== plainHash) fail(name, 'decrypted bytes differ from the pinned hash');
  if (opened.via !== flavour) fail(name, `read as ${opened.via}, expected ${flavour}`);
  if (opened.integrity !== integrity) fail(name, `integrity ${opened.integrity}, expected ${integrity}`);

  const healthy = await run(name, bytes, password);
  if (healthy.outcome !== 'noProblems') fail(name, `with its password: ${healthy.outcome} ${healthy.findings.map((f) => f.code).join(',')}`);
  if (!healthy.findings.some((f) => f.code === 'ENCRYPTED_OPENED')) fail(name, 'no ENCRYPTED_OPENED finding');
  if (healthy.output) fail(name, 'an intact protected file produced an output');

  if (password !== 'VelvetSweatshop') {
    const without = await run(name, bytes, undefined);
    if (without.password !== 'needed') fail(name, `without a password: ${without.outcome} ${without.password}`);
  }
  const wrong = await run(name, bytes, `${password}-wrong`);
  counts.wrong++;
  if (wrong.outcome !== 'notSupported' || wrong.password !== 'wrong') fail(name, `wrong password: ${wrong.outcome} ${wrong.password}`);
  if (quiet(wrong).includes(`${password}-wrong`)) fail(name, 'the wrong password is in the result');

  for (const kind of KINDS) {
    for (let i = 0; i < 2; i++) {
      const id = `${name} ${kind} ${i}`;
      let damaged;
      let result;
      try {
        damaged = damage(bytes, kind, caseSeed(name, kind, i), kind === 'concat' ? { other: bytes } : null).bytes;
        result = await run(name, damaged, password);
      } catch (error) {
        fail(id, `threw ${error && error.message}`);
        continue;
      }
      counts.lab++;
      const key = result.password ? 'prompt' : result.outcome;
      outcomes[key] = (outcomes[key] || 0) + 1;
      if (result.findings.some((f) => f.code === 'INTERNAL_ERROR')) fail(id, 'internal error');
      if (quiet(result).includes(password) && password.length > 4) fail(id, 'the password is in the result');
      if (result.outcome === 'noProblems' && integrity === 'ok') {
        const again = await plainOf(damaged, password);
        if (!again || again.integrity !== 'ok' || sha256(again.bytes) !== plainHash) fail(id, 'No problems found for a file whose protected content or integrity check differs from the original');
      }
      if (result.output) {
        counts.labOutputs++;
        if (result.output.bytes[0] !== 0x50 || result.output.bytes[1] !== 0x4b) fail(id, 'the output is not a package');
        if (result.verified !== true) fail(id, 'an output that was not verified');
        if (!result.findings.some((f) => f.code === 'ENCRYPTED_OUTPUT_OPEN')) fail(id, 'an unprotected output without the note that says so');
      }
    }
  }
}

console.log(JSON.stringify({ ...counts, labOutcomes: outcomes, failures: failures.length }));
if (failures.length > 0) {
  for (const line of failures.slice(0, 40)) console.log(line);
  process.exit(1);
}
