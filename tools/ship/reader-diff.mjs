import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readCfb } from '../../js/core/cfb/read.js';
import { arg, fetchPinned, root } from './fetch.mjs';

const ref = arg('ref', 'HEAD~1');
const family = arg('family', 'doc');
const file = family === 'ppt' ? 'js/core/legacy/ppt.js' : 'js/core/legacy/doc.js';
const oldPath = join('/tmp', `reader-${family}-${ref.replace(/\W/g, '_')}.mjs`);
execFileSync('sh', ['-c', `git -C ${root} show ${ref}:${file} > ${oldPath}`]);
const current = await import(join(root, file));
const previous = await import(oldPath);
const exts = family === 'ppt' ? ['ppt', 'pps'] : ['doc', 'dot'];
const dir = join(root, 'corpus', 'cache', 'reach', 'cfb');
mkdirSync(dir, { recursive: true });
const index = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8')).filter((e) => e.healthy && exts.includes(e.ext));
await fetchPinned(index, dir);

let read = 0;
let identical = 0;
const different = [];
for (const name of readdirSync(dir).filter((x) => exts.some((e) => x.endsWith(`.${e}`)))) {
  let cfb;
  try {
    cfb = readCfb(new Uint8Array(readFileSync(join(dir, name))));
  } catch {
    continue;
  }
  if (!cfb.ok) continue;
  const find = (n) => {
    const entry = cfb.find(n) || cfb.orphans.find((o) => o.name.toUpperCase() === n.toUpperCase());
    return entry ? cfb.read(entry) : null;
  };
  let a;
  let b;
  if (family === 'ppt') {
    const stream = find('PowerPoint Document');
    if (!stream) continue;
    const pick = (r) => JSON.stringify([r.slides, r.findings]);
    a = pick(previous.readPpt(stream));
    b = pick(current.readPpt(stream));
  } else {
    const word = find('WordDocument');
    if (!word) continue;
    const streams = { word, '0Table': find('0Table'), '1Table': find('1Table') };
    const pick = (r) => JSON.stringify([r.status, r.paragraphs, r.findings.map((f) => f.code)]);
    a = pick(previous.readDoc(streams));
    b = pick(current.readDoc(streams));
  }
  read++;
  if (a === b) identical++;
  else different.push(name);
}
console.log(JSON.stringify({ ref, family, read, identical, different: different.length }));
for (const name of different.slice(0, 30)) console.log(name);
