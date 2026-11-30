import { readCfb } from '../cfb/read.js';
import { notSupportedResult, finding } from '../report.js';
import { copy } from '../../copy.js';
import { decryptPackage, readInfo, DEFAULT_PASSWORD } from './index.js';

function blocked(identity, key, state) {
  const result = notSupportedResult(identity);
  result.sentence = copy.encrypted[key];
  if (state) result.password = state;
  return result;
}

function wholeBuffer(bytes) {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

export async function encryptedResult(input, bytes, identity, env, run) {
  if (input.decrypted) return blocked(identity, 'unsupported');
  const cfb = readCfb(bytes);
  const infoEntry = cfb.ok ? cfb.find('EncryptionInfo') : null;
  const packageEntry = cfb.ok ? cfb.find('EncryptedPackage') : null;
  if (!infoEntry || !packageEntry) return blocked(identity, 'damaged');
  const info = cfb.read(infoEntry);
  const stream = cfb.read(packageEntry);
  if (!info || !stream) return blocked(identity, 'damaged');
  const parsed = readInfo(info.bytes);
  if (parsed.kind === 'damaged') return blocked(identity, 'damaged');
  if (parsed.kind === 'unsupported') return blocked(identity, 'unsupported');
  if (stream.bytes.length < 8) return blocked(identity, 'missing');

  const supplied = typeof input.password === 'string' && input.password.length > 0;
  let byDefault = false;
  let opened = await decryptPackage(info.bytes, stream, supplied ? input.password : DEFAULT_PASSWORD);
  if (!opened.ok && supplied === false && opened.reason === 'wrongPassword') return blocked(identity, 'needed', 'needed');
  if (opened.ok && !supplied) byDefault = true;
  if (!opened.ok) {
    if (opened.reason === 'wrongPassword') return blocked(identity, 'wrong', 'wrong');
    if (opened.reason === 'noCrypto') return blocked(identity, 'noCrypto');
    if (opened.reason === 'noPackage') return blocked(identity, 'missing');
    return blocked(identity, opened.reason === 'unsupported' ? 'unsupported' : 'damaged');
  }

  const plain = opened.bytes;
  const inner = await run({ ...input, size: plain.length, buffer: wholeBuffer(plain), decrypted: true, forceOutput: opened.integrity === 'mismatch' });
  const notes = [finding('ENCRYPTED_OPENED', null, { byDefault })];
  if (opened.lostUnits > 0) notes.push(finding('ENCRYPTED_PART_LOST', null, { n: opened.lostUnits, unit: opened.unit }));
  if (opened.short) notes.push(finding('ENCRYPTED_SHORT'));
  if (opened.integrity === 'mismatch') notes.push(finding('ENCRYPTED_INTEGRITY'));
  if (inner.output) notes.push(finding('ENCRYPTED_OUTPUT_OPEN'));
  inner.findings = [...notes, ...inner.findings];
  inner.encrypted = true;
  return inner;
}
