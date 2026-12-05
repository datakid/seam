import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from '/home/claude/seam/vendor/fflate.module.js';
const f = unzipSync(new Uint8Array(readFileSync('/home/claude/seam/corpus/cache/reach/odf-gen/odf-libreoffice-tdf91095.odt')));
for (const n of ['content.xml','styles.xml']) { const t = strFromU8(f[n]); for (const m of t.matchAll(/.{0,60}A\/.{0,60}/g)) console.log(n, JSON.stringify(m[0])); }
