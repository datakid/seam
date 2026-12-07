import { zipSync } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';

const enc = (s) => new TextEncoder().encode(s);
const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
const head = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
const tail = '</w:body></w:document>';
const base = (document, extra = {}) => zipSync({ '[Content_Types].xml': enc(types), '_rels/.rels': enc(rels), 'word/document.xml': document, ...extra });

async function run(name, bytes) {
  const copy = bytes.slice();
  const started = Date.now();
  let result;
  try {
    result = await runPipeline({ name, size: copy.length, buffer: copy.buffer }, nodeEnv);
  } catch (error) {
    return { outcome: 'THROW', seconds: (Date.now() - started) / 1000, note: String(error.message).slice(0, 60) };
  }
  return { outcome: result.outcome, seconds: (Date.now() - started) / 1000, note: (result.sentence || '').slice(0, 70) };
}

const cases = [];
const bomb = new Uint8Array(300 * 1024 * 1024);
bomb.set(enc(`${head}<w:p><w:r><w:t>`), 0);
cases.push(['bomb of 300 MB', base(bomb), (r) => r.outcome === 'failed' && r.seconds < 30]);

const many = {};
for (let i = 0; i < 60000; i++) many[`word/media/x${i}.bin`] = enc(`x${i}`);
const text = enc(`${head}<w:p><w:r><w:t>Hello</w:t></w:r></w:p>${tail}`);
const manyZip = zipSync({ '[Content_Types].xml': enc(types), '_rels/.rels': enc(rels), 'word/document.xml': text, ...many }, { level: 0 });
cases.push(['60,000 entries intact', manyZip, (r) => r.outcome !== 'THROW' && r.outcome !== 'failed' && r.seconds < 30]);
cases.push(['60,000 entries truncated', manyZip.slice(0, Math.floor(manyZip.length * 0.7)), (r) => r.outcome !== 'THROW' && r.seconds < 30]);

for (const depth of [3000, 20000]) {
  const nested = enc(`${head}${'<w:p>'.repeat(depth)}<w:r><w:t>Hi</w:t></w:r>${'</w:p>'.repeat(depth)}${tail}`);
  cases.push([`well-formed nesting ${depth}`, base(nested), (r) => r.outcome === 'noProblems']);
}

for (const depth of [20000, 100000]) {
  const unclosed = enc(`${head}${'<w:p>'.repeat(depth)}<w:r><w:t>Hi`);
  cases.push([`nesting ${depth} with the end of the part missing`, base(unclosed), (r) => r.outcome !== 'THROW' && r.seconds < 15]);
}

let failed = 0;
for (const [name, bytes, ok] of cases) {
  const r = await run('robust.docx', bytes);
  const pass = ok(r);
  if (!pass) failed++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}: ${r.outcome}, ${r.seconds.toFixed(1)} s, ${r.note}`);
}
process.exit(failed ? 1 : 0);
