import { crc32 } from '../js/core/crc32.js';
import { correctXmlBit, recoverXmlEntries } from '../js/core/bit-recovery.js';
import { verifyPackage } from '../js/core/verify.js';
import { strictRead } from '../js/core/zip-read.js';
import { buildDocx, buildXlsx } from '../js/core/salvage.js';
import { buildPptx } from '../js/core/legacy/pptx.js';
import { example } from '../js/sample.js';
import { runPipeline } from '../js/core/pipeline.js';
import { zipSync, unzipSync } from '../vendor/fflate.module.js';

const env = { progress() {}, isWellFormed: text => !new DOMParser().parseFromString(text, 'application/xml').querySelector('parsererror') };
const encode = text => new TextEncoder().encode(text);
const decode = bytes => new TextDecoder().decode(bytes);
const run = bytes => runPipeline({ name: 'notes.docx', buffer: bytes.slice().buffer, size: bytes.length }, env);
let pass = 0;
let fail = 0;
async function check(name, test) {
  const row = document.createElement('li');
  document.querySelector('#checks').append(row);
  try {
    if (!await test()) throw new Error('unexpected result');
    row.textContent = `PASS — ${name}`;
    pass++;
  } catch (error) {
    row.textContent = `FAIL — ${name}: ${error.message}`;
    fail++;
  }
}
const xml = encode('<doc>Résumé 2026</doc>');
await check('All single-bit positions, including UTF-8, without input mutation', () => {
  for (let i = 0; i < xml.length * 8; i++) {
    const bad = xml.slice();
    bad[i >> 3] ^= 1 << (i & 7);
    const fix = correctXmlBit(bad, crc32(xml));
    if (!fix || fix.offset !== (i >> 3) || !fix.data.every((b, j) => b === xml[j]) || bad[i >> 3] === xml[i >> 3]) return false;
  }
  return true;
});
await check('No correction of an intact part', () => !correctXmlBit(xml, crc32(xml)));
await check('Reject a two-bit change', () => {
  const bad = xml.slice();
  bad[3] ^= 3;
  return !correctXmlBit(bad, crc32(xml));
});
await check('Reject malformed XML even with matching checksum', () => !correctXmlBit(encode('<b>'), crc32(encode('<c>'))));
await check('Skip large parts', () => !correctXmlBit(new Uint8Array(1048577), 123));
await check('Do not guess when ZIP headers disagree', () => {
  const input = example();
  const strict = strictRead(input);
  const bad = strict.entries.find(e => e.state === 'crcMismatch');
  input[bad.lho + 14] ^= 1;
  return recoverXmlEntries(input, strict, [bad])[0].state === 'crcMismatch';
});
await check('Leave a healthy document unchanged', async () => (await run(buildDocx(['Healthy document']))).outcome === 'noProblems');
await check('Repair sample, recover exact wording, recheck copy', async () => {
  const result = await run(example());
  if (!result.verified || !result.findings.some(f => f.code === 'ZIP_XML_BIT')) return false;
  const text = decode(unzipSync(result.output.bytes)['word/document.xml']);
  return text.includes('The workshop begins at noon.') && (await run(result.output.bytes)).outcome === 'noProblems';
});
for (const [label, bytes, main, attr] of [
  ['Workbook', buildXlsx([{name:'One',rows:[]},{name:'Two',rows:[]}]), 'xl/workbook.xml', 'rId2'],
  ['Presentation', buildPptx([{paragraphs:[]},{paragraphs:[]}]), 'ppt/presentation.xml', 'rId3']
]) {
  await check(`${label}: accept generated package`, async () => (await verifyPackage(bytes, env)).ok);
  await check(`${label}: reject a broken second link`, async () => {
    const parts = unzipSync(bytes);
    parts[main] = encode(decode(parts[main]).replace(`r:id="${attr}"`, 'r:id="missing"'));
    return !(await verifyPackage(zipSync(parts), env)).ok;
  });
}
document.querySelector('#status').textContent = `${pass} passed, ${fail} failed`;
