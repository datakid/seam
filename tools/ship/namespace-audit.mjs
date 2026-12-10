import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, zipSync, strFromU8, strToU8 } from '../../vendor/fflate.module.js';
import { runPipeline } from '../../js/core/pipeline.js';
import { nodeEnv } from '../../tests/support/reach/node-env.mjs';
import { root } from './fetch.mjs';

const dir = join(root, 'corpus', 'cache', 'files');
const swaps = [
  ['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'],
  ['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main'],
  ['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'],
  ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships']
];
const mains = [
  ['docx', 'word/document.xml', /<w:document\b[^>]*>/],
  ['xlsx', 'xl/worksheets/sheet1.xml', /<worksheet\b[^>]*>/],
  ['pptx', 'ppt/presentation.xml', /<p:presentation\b[^>]*>/]
];
const damages = {
  'wrong namespace address': (tag) => tag.replace(/(xmlns(?::\w+)?="http:\/\/(?:schemas\.openxmlformats\.org\/[a-z]+ml\/2006|purl\.oclc\.org\/ooxml\/[a-z]+ml)\/ma)in"/, '$1im"'),
  'namespace declaration lost': (tag) => tag.replace(/ xmlns(?::\w+)?="http:\/\/(?:schemas\.openxmlformats\.org\/[a-z]+ml\/2006|purl\.oclc\.org\/ooxml\/[a-z]+ml)\/main"/, '')
};
const strictCopy = (z) => {
  const out = {};
  for (const [name, bytes] of Object.entries(z)) {
    if ((name.endsWith('.xml') || name.endsWith('.rels')) && name !== '[Content_Types].xml') {
      let text = strFromU8(bytes);
      for (const [a, b] of swaps) text = text.split(a).join(b);
      out[name] = strToU8(text);
    } else out[name] = bytes;
  }
  return out;
};

let clean = 0;
const report = [];
for (const variant of ['transitional', 'strict']) {
  for (const [ext, part, rootRe] of mains) {
    const names = readdirSync(dir).filter((n) => n.endsWith(`.${ext}`)).sort().filter((_, i, all) => i % Math.max(1, Math.floor(all.length / 20)) === 0).slice(0, 20);
    for (const [damageName, apply] of Object.entries(damages)) {
      const tally = {};
      for (const name of names) {
        let z;
        try {
          z = unzipSync(new Uint8Array(readFileSync(join(dir, name))));
        } catch {
          continue;
        }
        if (!z[part]) continue;
        if (variant === 'strict') z = strictCopy(z);
        const doc = strFromU8(z[part]);
        const tag = doc.match(rootRe);
        if (!tag) continue;
        const damaged = apply(tag[0]);
        if (damaged === tag[0]) continue;
        const zip = zipSync({ ...z, [part]: strToU8(doc.replace(tag[0], damaged)) });
        const result = await runPipeline({ name, size: zip.length, buffer: zip.slice().buffer }, nodeEnv);
        tally[result.outcome] = (tally[result.outcome] || 0) + 1;
      }
      const falseClean = tally.noProblems || 0;
      clean += falseClean;
      report.push(`${falseClean ? 'FAIL' : 'ok  '} ${variant} ${ext} ${part}, ${damageName}: ${JSON.stringify(tally)}`);
    }
  }
}
for (const line of report) console.log(line);
console.log(JSON.stringify({ damagedFilesLabelledNoProblems: clean }));
process.exit(clean ? 1 : 0);
