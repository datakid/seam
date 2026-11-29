import { test, assert, eq, env, bytesEqual } from './harness.js';
import { pack } from './fixtures.js';
import { xlsbEntries, visioEntries, VISIO_TYPES, XLSB_TYPE } from './zipkinds-fixtures.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyZipKind, ZIP_KINDS } from '../js/core/zipkinds.js';
import { copy } from '../js/copy.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';

const KEYS = ['xlsb', ...Object.keys(VISIO_TYPES)];
const entriesOf = (key) => (key === 'xlsb' ? xlsbEntries() : visioEntries(key));

async function run(entries, name) {
  const bytes = (entries instanceof Uint8Array ? entries : pack(entries)).slice();
  const result = await runPipeline({ name, size: bytes.length, buffer: bytes.buffer }, env);
  const files = result.output ? unzipSync(new Uint8Array(result.output.bytes)) : {};
  return { result, files, codes: result.findings.map((f) => f.code) };
}

const typeOf = (files, name) => {
  const text = strFromU8(files['[Content_Types].xml']);
  const override = [...text.matchAll(/<Override\s+PartName="([^"]+)"\s+ContentType="([^"]+)"/g)].find((m) => m[1].slice(1) === name);
  if (override) return override[2];
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const found = [...text.matchAll(/<Default\s+Extension="([^"]+)"\s+ContentType="([^"]+)"/g)].find((m) => m[1].toLowerCase() === ext);
  return found ? found[2] : null;
};

const without = (entries, ...names) => entries.filter(([name]) => !names.includes(name));
const replace = (entries, name, content) => entries.map((entry) => (entry[0] === name ? [name, content] : entry));

for (const key of KEYS) {
  test(`${key}: a healthy file is reported as No problems found, as its own kind`, async () => {
    const { result } = await run(entriesOf(key), `n.${key}`);
    eq(result.outcome, 'noProblems', JSON.stringify(result.findings.map((f) => f.code)));
    eq(result.detected.kind, key);
    eq(result.detected.label, `${copy.formats[key]} (.${key})`);
    assert(!result.output, 'a healthy file is not rewritten');
  });

  test(`${key}: a missing content types list is rebuilt with the same type for every part`, async () => {
    const entries = entriesOf(key);
    const original = unzipSync(pack(entries));
    const { result, files, codes } = await run(without(entries, '[Content_Types].xml'), `n.${key}`);
    eq(result.outcome, 'repaired', codes.join(','));
    assert(codes.includes('CT_REBUILT'), 'rebuilt');
    for (const name of Object.keys(original)) {
      if (name === '[Content_Types].xml') continue;
      eq(typeOf(files, name), typeOf(original, name), name);
    }
    eq(result.output.mime, ZIP_KINDS[key].mime);
    eq(result.output.name, `n (repaired).${key}`);
  });

  test(`${key}: missing root relationships are rebuilt and point at the main part`, async () => {
    const entries = entriesOf(key);
    const original = unzipSync(pack(entries));
    const { result, files, codes } = await run(without(entries, '_rels/.rels'), `n.${key}`);
    eq(result.outcome, 'repaired', codes.join(','));
    assert(codes.includes('ROOT_RELS_REBUILT'), 'rebuilt');
    const sets = (map) => [...strFromU8(map['_rels/.rels']).matchAll(/Type="([^"]+)"\s+Target="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`).sort();
    const want = sets(original);
    const got = sets(files);
    assert(want.every((line) => got.includes(line)), `${want.join('; ')} vs ${got.join('; ')}`);
  });

  test(`${key}: binary parts and untouched parts come back byte for byte after a package repair`, async () => {
    const entries = entriesOf(key);
    const original = unzipSync(pack(entries));
    const { result, files } = await run(without(entries, '[Content_Types].xml', '_rels/.rels'), `n.${key}`);
    assert(result.output, 'output');
    for (const name of Object.keys(original)) {
      if (name === '[Content_Types].xml' || name === '_rels/.rels') continue;
      assert(files[name] && bytesEqual(files[name], original[name]), `${name} is unchanged`);
    }
  });

  test(`${key}: the output of a repair passes the kind's own structural verification`, async () => {
    const { result } = await run(without(entriesOf(key), '[Content_Types].xml'), `n.${key}`);
    const verdict = await verifyZipKind(new Uint8Array(result.output.bytes), env, ZIP_KINDS[key]);
    assert(verdict.ok, JSON.stringify(verdict.failed));
  });
}

test('a Visio file with no content types is told apart by its extension, and a stencil stays a stencil', async () => {
  const { result, files } = await run(without(visioEntries('vssx'), '[Content_Types].xml'), 'n.vssx');
  eq(result.detected.kind, 'vssx');
  eq(typeOf(files, 'visio/document.xml'), VISIO_TYPES.vssx);
});

test('a Visio file with no content types and a different extension gets the default drawing kind', async () => {
  const { result } = await run(without(visioEntries('vsdx'), '[Content_Types].xml'), 'n.zip');
  eq(result.detected.kind, 'vsdx');
  assert(result.findings.some((f) => f.code === 'EXTENSION_CORRECTED'), 'extension corrected');
  eq(result.output.name, 'n (repaired).vsdx');
});

test('the content type of the main part decides the Visio kind, even under the wrong extension', async () => {
  const { result } = await run(visioEntries('vsdm'), 'n.vsdx');
  eq(result.detected.kind, 'vsdm');
  eq(result.outcome, 'repaired');
  eq(result.output.name, 'n (repaired).vsdm');
});

test('an xlsb with an xlsx name keeps its binary workbook and gets its extension fixed', async () => {
  const entries = xlsbEntries();
  const { result, files } = await run(entries, 'n.xlsx');
  eq(result.detected.kind, 'xlsb');
  eq(result.output.name, 'n (repaired).xlsb');
  assert(bytesEqual(files['xl/workbook.bin'], unzipSync(pack(entries))['xl/workbook.bin']), 'workbook.bin unchanged');
});

test('a lost part that mattered takes its links with it and the result is Partially repaired', async () => {
  const entries = without(visioEntries('vsdx'), 'visio/pages/page1.xml');
  const { result, files, codes } = await run(entries, 'n.vsdx');
  eq(result.outcome, 'partial', codes.join(','));
  assert(codes.includes('PARTS_MISSING'), 'reported');
  assert(codes.includes('REL_REMOVED'), 'link removed');
  assert(!strFromU8(files['visio/pages/_rels/pages.xml.rels']).includes('page1.xml'), 'link gone');
  assert(!strFromU8(files['[Content_Types].xml']).includes('visio/pages/page1.xml'), 'override gone');
  assert(codes.includes('REF_REMOVED'), 'page entry removed');
  assert(!strFromU8(files['visio/pages/pages.xml']).includes('<Page '), 'no page entry points at the lost page');
  const verdict = await verifyZipKind(new Uint8Array(result.output.bytes), env, ZIP_KINDS.vsdx);
  assert(verdict.ok, JSON.stringify(verdict.failed));
});

test('a lost master takes its entry in the master list with it and keeps the other masters', async () => {
  const entries = replace(visioEntries('vsdx'), 'visio/masters/masters.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Masters xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><Master ID="1"><Rel r:id="rId1"/></Master><Master ID="2"><Rel r:id="rId2"/></Master></Masters>');
  const kept = replace(entries, 'visio/masters/_rels/masters.xml.rels', strFromU8(unzipSync(pack(visioEntries('vsdx')))['visio/masters/_rels/masters.xml.rels']).replace('</Relationships>', '<Relationship Id="rId2" Type="http://schemas.microsoft.com/visio/2010/relationships/master" Target="master2.xml"/></Relationships>'));
  const { result, files, codes } = await run(kept, 'n.vsdx');
  eq(result.outcome, 'partial', codes.join(','));
  const list = strFromU8(files['visio/masters/masters.xml']);
  assert(list.includes('rId1') && !list.includes('rId2'), list);
  assert(codes.includes('REF_REMOVED'), 'reported');
});

test('a healthy Visio file with a complete page list is not touched by the list sweep', async () => {
  const { codes } = await run(visioEntries('vsdx'), 'n.vsdx');
  assert(!codes.includes('REF_REMOVED'), codes.join(','));
});

test('a lost optional part does not make the result Partially repaired', async () => {
  const entries = without(xlsbEntries(), 'docProps/core.xml');
  const { result, codes } = await run(entries, 'n.xlsb');
  eq(result.outcome, 'repaired', codes.join(','));
  assert(!codes.includes('PARTS_MISSING'), 'no loss reported');
});

test('a content types list that misses a part is completed for the parts Seam knows', async () => {
  const full = strFromU8(unzipSync(pack(visioEntries('vsdx')))['[Content_Types].xml']);
  const short = full.replace('<Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/>', '');
  assert(short !== full, 'fixture has the override');
  const { result, files, codes } = await run(replace(visioEntries('vsdx'), '[Content_Types].xml', short), 'n.vsdx');
  eq(result.outcome, 'repaired', codes.join(','));
  eq(typeOf(files, 'visio/windows.xml'), 'application/vnd.ms-visio.windows+xml');
});

test('a part Seam does not know stops the rebuild of a missing content types list', async () => {
  const entries = [...without(visioEntries('vsdx'), '[Content_Types].xml'), ['visio/comments.xml', '<Comments/>']];
  const { result } = await run(entries, 'n.vsdx');
  eq(result.outcome, 'failed');
  assert(result.sentence.includes(copy.reasons.zipKindTypes), result.sentence);
  assert(!result.output, 'no output');
});

test('a part Seam does not know is left alone when the file already types it', async () => {
  const types = strFromU8(unzipSync(pack(visioEntries('vsdx')))['[Content_Types].xml']).replace('</Types>', '<Override PartName="/visio/comments.xml" ContentType="application/vnd.ms-visio.comments+xml"/></Types>');
  const entries = replace([...visioEntries('vsdx'), ['visio/comments.xml', '<Comments/>']], '[Content_Types].xml', types);
  const { result, codes } = await run(entries, 'n.vsdx');
  eq(result.outcome, 'noProblems', codes.join(','));
});

test('a Visio XML part cut in half is closed, the result is reported as a loss and nothing binary changes', async () => {
  const entries = visioEntries('vsdx');
  const cut = replace(entries, 'visio/pages/page1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><PageContents xmlns="http://schemas.microsoft.com/office/visio/2012/main"><Shapes><Shape ID="1" Type="Shape"><Text>Bo');
  const { result, files, codes } = await run(cut, 'n.vsdx');
  eq(result.outcome, 'partial', codes.join(','));
  const original = unzipSync(pack(entries));
  assert(bytesEqual(files['docProps/thumbnail.emf'], original['docProps/thumbnail.emf']), 'thumbnail unchanged');
  const verdict = await verifyZipKind(new Uint8Array(result.output.bytes), env, ZIP_KINDS.vsdx);
  assert(verdict.ok, JSON.stringify(verdict.failed));
});

test('a file cut short in the middle never crashes and its output, when there is one, passes verification', async () => {
  for (const key of ['xlsb', 'vsdx']) {
    const whole = pack(entriesOf(key));
    for (const keep of [0.95, 0.8, 0.6, 0.4]) {
      const { result } = await run(whole.slice(0, Math.floor(whole.length * keep)), `n.${key}`);
      assert(['repaired', 'partial', 'failed', 'notSupported'].includes(result.outcome), `${key} ${keep} ${result.outcome}`);
      if (result.output) {
        const verdict = await verifyZipKind(new Uint8Array(result.output.bytes), env, ZIP_KINDS[key]);
        assert(verdict.ok, `${key} ${keep} ${JSON.stringify(verdict.failed)}`);
      }
    }
  }
});

test('xlsx, docx and pptx never take the xlsb and Visio path', async () => {
  const { xlsx, docx, pptx } = await import('./fixtures.js');
  for (const [name, bytes] of [['n.xlsx', xlsx()], ['n.docx', docx()], ['n.pptx', pptx()]]) {
    const { result } = await run(bytes, name);
    assert(!['xlsb', ...Object.keys(VISIO_TYPES)].includes(result.detected.kind), `${name} ${result.detected.kind}`);
  }
});

test('the xlsb main type constant matches the one the fixtures carry', () => {
  eq(ZIP_KINDS.xlsb.type, XLSB_TYPE);
  for (const key of Object.keys(VISIO_TYPES)) eq(ZIP_KINDS[key].type, VISIO_TYPES[key]);
});
