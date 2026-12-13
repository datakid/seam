import { test, assert, eq, env } from './harness.js';
import { docxEntries, xlsxEntries, pptxEntries, pack } from './fixtures.js';
import { runPipeline } from '../js/core/pipeline.js';
import { verifyPackage } from '../js/core/verify.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';

async function run(name, entries) {
  const bytes = pack(entries).slice();
  return runPipeline({ name, size: bytes.length, buffer: bytes.buffer }, env);
}

const without = (entries, ...names) => entries.filter(([name]) => !names.includes(name));
const codes = (result) => result.findings.map((f) => f.code);

function files(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  return unzipSync(out);
}

const text = (result, name) => strFromU8(files(result)[name]);

async function verified(result, key) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const verdict = await verifyPackage(out, env, { key, ext: key });
  assert(verdict.ok, JSON.stringify(verdict.failed));
}

const PPTX_RELS = ['ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/_rels/slideMaster1.xml.rels', 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', 'ppt/slideLayouts/_rels/slideLayout2.xml.rels'];

test('rels rebuild: a deck that lost the relationships of its presentation, master and layouts gets them back from the names of its parts', async () => {
  const result = await run('d.pptx', without(pptxEntries(), '_rels/.rels', ...PPTX_RELS));
  assert(result.output, JSON.stringify(codes(result)));
  eq(result.outcome, 'repaired', JSON.stringify(codes(result)));
  assert(codes(result).includes('RELS_REBUILT') && codes(result).includes('PPTX_SLIDE_ORDER_GUESSED'), JSON.stringify(codes(result)));
  const presentation = text(result, 'ppt/_rels/presentation.xml.rels');
  assert(presentation.includes('Id="rId1"') && presentation.includes('Target="slideMasters/slideMaster1.xml"'), presentation);
  for (const [id, slide] of [['rId2', 'slide1'], ['rId3', 'slide2'], ['rId4', 'slide3']]) {
    assert(presentation.includes(`Id="${id}"`) && presentation.includes(`Target="slides/${slide}.xml"`), `${id} to ${slide}`);
  }
  assert(presentation.includes('Target="theme/theme1.xml"'), 'theme linked');
  const master = text(result, 'ppt/slideMasters/_rels/slideMaster1.xml.rels');
  assert(master.includes('Id="rId1"') && master.includes('slideLayout1.xml') && master.includes('Id="rId2"') && master.includes('slideLayout2.xml'), master);
  assert(text(result, 'ppt/slideLayouts/_rels/slideLayout2.xml.rels').includes('Target="../slideMasters/slideMaster1.xml"'), 'layout points at its master');
  eq(result.findings.filter((f) => f.code === 'PPTX_SLIDE_REMOVED').length, 0);
  await verified(result, 'pptx');
});

test('rels rebuild: with two masters the layouts are shared out in file order by the number each master lists', async () => {
  const entries = pptxEntries();
  const two = entries.map(([name, content]) => {
    if (name === 'ppt/slideMasters/slideMaster1.xml') return [name, content.replace('<p:sldLayoutId id="2147483650" r:id="rId2"/>', '')];
    return [name, content];
  });
  const master2 = two.find(([name]) => name === 'ppt/slideMasters/slideMaster1.xml')[1].replace('<p:sldLayoutId id="2147483649" r:id="rId1"/>', '<p:sldLayoutId id="2147483651" r:id="rId1"/>');
  const extended = [...two, ['ppt/slideMasters/slideMaster2.xml', master2]];
  const result = await run('d.pptx', without(extended, ...PPTX_RELS));
  assert(result.output, JSON.stringify(codes(result)));
  assert(text(result, 'ppt/slideMasters/_rels/slideMaster1.xml.rels').includes('slideLayout1.xml'), 'master 1 has the first layout');
  assert(text(result, 'ppt/slideMasters/_rels/slideMaster2.xml.rels').includes('slideLayout2.xml'), 'master 2 has the second');
  assert(text(result, 'ppt/slideLayouts/_rels/slideLayout2.xml.rels').includes('slideMaster2.xml'), 'layout 2 points at master 2');
});

test('rels rebuild: a deck that lost its presentation part is given a new one that lists the masters and slides that remain', async () => {
  const result = await run('d.pptx', without(pptxEntries(), '_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  eq(result.outcome, 'partial', JSON.stringify(codes(result)));
  const note = result.findings.find((f) => f.code === 'PPTX_PRESENTATION_REBUILT');
  assert(note, JSON.stringify(codes(result)));
  eq(note.severity, 'loss');
  eq(note.data.n, 3);
  const presentation = text(result, 'ppt/presentation.xml');
  eq((presentation.match(/<p:sldId /g) || []).length, 3);
  assert(presentation.includes('<p:sldMasterId id="2147483651"'), 'master id above every layout id');
  assert(presentation.includes('cx="9144000" cy="6858000"'), 'four to three when nothing says otherwise');
  assert(text(result, 'ppt/slides/slide2.xml').includes('Slide 2'), 'slide content kept');
  await verified(result, 'pptx');
});

test('rels rebuild: a workbook that lost its relationships gets its sheets and styles linked again', async () => {
  const result = await run('w.xlsx', without(xlsxEntries(), 'xl/_rels/workbook.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  assert(codes(result).includes('RELS_REBUILT'), JSON.stringify(codes(result)));
  const rels = text(result, 'xl/_rels/workbook.xml.rels');
  assert(rels.includes('Target="worksheets/sheet1.xml"') && rels.includes('Target="worksheets/sheet2.xml"'), rels);
  assert(rels.includes('Target="styles.xml"') && rels.includes('Target="sharedStrings.xml"'), rels);
  eq(text(result, 'xl/workbook.xml').match(/<sheet /g).length, 2);
  await verified(result, 'xlsx');
});

test('rels rebuild: a workbook that lost its workbook part is given a new one with numbered sheet names, and the loss is reported', async () => {
  const result = await run('w.xlsx', without(xlsxEntries(), '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  eq(result.outcome, 'partial', JSON.stringify(codes(result)));
  const note = result.findings.find((f) => f.code === 'XLSX_WORKBOOK_REBUILT');
  assert(note, JSON.stringify(codes(result)));
  eq(note.severity, 'loss');
  eq(note.data.n, 2);
  const workbook = text(result, 'xl/workbook.xml');
  assert(workbook.includes('name="Sheet1"') && workbook.includes('name="Sheet2"'), workbook);
  assert(text(result, 'xl/worksheets/sheet1.xml').includes('<sheetData>'), 'sheet data kept');
  await verified(result, 'xlsx');
});

test('rels rebuild: a document that lost its relationships keeps its styles', async () => {
  const result = await run('d.docx', without(docxEntries(), 'word/_rels/document.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  assert(codes(result).includes('RELS_REBUILT'), JSON.stringify(codes(result)));
  const rels = text(result, 'word/_rels/document.xml.rels');
  assert(rels.includes('Target="styles.xml"'), rels);
  await verified(result, 'docx');
});

test('rels rebuild: a package whose relationships are all there is left alone', async () => {
  for (const [name, entries] of [['a.docx', docxEntries()], ['a.xlsx', xlsxEntries()], ['a.pptx', pptxEntries()]]) {
    const result = await run(name, entries);
    assert(!codes(result).includes('RELS_REBUILT') && !codes(result).includes('XLSX_WORKBOOK_REBUILT') && !codes(result).includes('PPTX_PRESENTATION_REBUILT'), `${name} ${JSON.stringify(codes(result))}`);
  }
});

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS_TEXT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const SML_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const relsText = (list) => `${DECL}<Relationships xmlns="${PKG_NS}">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL_NS_TEXT}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

function pivotEntries() {
  const entries = xlsxEntries();
  const named = new Map(entries);
  const types = named.get('[Content_Types].xml').replace('</Types>', `<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="${SML_TYPE}pivotCacheDefinition+xml"/><Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="${SML_TYPE}pivotTable+xml"/></Types>`);
  const workbook = named.get('xl/workbook.xml').replace('</workbook>', '<pivotCaches><pivotCache cacheId="7" r:id="rId9"/></pivotCaches></workbook>');
  const workbookRels = named.get('xl/_rels/workbook.xml.rels').replace('</Relationships>', `<Relationship Id="rId9" Type="${REL_NS_TEXT}/pivotCacheDefinition" Target="pivotCache/pivotCacheDefinition1.xml"/></Relationships>`);
  const replaced = entries.map(([name, content]) => {
    if (name === '[Content_Types].xml') return [name, types];
    if (name === 'xl/workbook.xml') return [name, workbook];
    if (name === 'xl/_rels/workbook.xml.rels') return [name, workbookRels];
    return [name, content];
  });
  return [
    ...replaced,
    ['xl/pivotCache/pivotCacheDefinition1.xml', `${DECL}<pivotCacheDefinition xmlns="${MAIN_NS}" refreshOnLoad="1" recordCount="0"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="Data"/></cacheSource><cacheFields count="1"><cacheField name="Item" numFmtId="0"><sharedItems/></cacheField></cacheFields></pivotCacheDefinition>`],
    ['xl/pivotTables/pivotTable1.xml', `${DECL}<pivotTableDefinition xmlns="${MAIN_NS}" name="PivotTable1" cacheId="7" dataCaption="Values" updatedVersion="3" minRefreshableVersion="3" createdVersion="3"><location ref="A3:B4" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/><pivotFields count="1"><pivotField showAll="0"/></pivotFields></pivotTableDefinition>`],
    ['xl/pivotTables/_rels/pivotTable1.xml.rels', relsText([['rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml']])],
    ['xl/worksheets/_rels/sheet2.xml.rels', relsText([['rId1', 'pivotTable', '../pivotTables/pivotTable1.xml']])]
  ];
}

const cacheLine = (workbook) => (workbook.match(/<pivotCaches>.*?<\/pivotCaches>/) || [''])[0];

test('rels rebuild: a workbook whose rebuilt relationships lost the pivot cache gets that relationship back under the id the workbook names', async () => {
  const result = await run('p.xlsx', without(pivotEntries(), 'xl/_rels/workbook.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  const note = result.findings.find((f) => f.code === 'PIVOT_CACHE_RELINKED');
  assert(note, JSON.stringify(codes(result)));
  eq(note.data.n, 1);
  eq(note.severity, 'repaired');
  assert(cacheLine(text(result, 'xl/workbook.xml')).includes('cacheId="7"'), cacheLine(text(result, 'xl/workbook.xml')));
  assert(/<Relationship [^>]*Id="rId9"[^>]*pivotCacheDefinition1\.xml/.test(text(result, 'xl/_rels/workbook.xml.rels')) || /<Relationship [^>]*pivotCacheDefinition1\.xml[^>]*Id="rId9"/.test(text(result, 'xl/_rels/workbook.xml.rels')), text(result, 'xl/_rels/workbook.xml.rels'));
  assert(files(result)['xl/pivotCache/pivotCacheDefinition1.xml'] && files(result)['xl/pivotTables/pivotTable1.xml'], 'pivot parts kept');
});

test('rels rebuild: a rebuilt workbook part lists the pivot cache of its pivot tables again', async () => {
  const result = await run('p.xlsx', without(pivotEntries(), '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels'));
  assert(result.output, JSON.stringify(codes(result)));
  assert(codes(result).includes('XLSX_WORKBOOK_REBUILT') && codes(result).includes('PIVOT_CACHE_RELINKED'), JSON.stringify(codes(result)));
  const workbook = text(result, 'xl/workbook.xml');
  const line = cacheLine(workbook);
  assert(line.includes('cacheId="7"') && /r:id="[^"]+"/.test(line), workbook);
  const id = /r:id="([^"]+)"/.exec(line)[1];
  const rels = text(result, 'xl/_rels/workbook.xml.rels');
  assert(new RegExp(`Id="${id}"`).test(rels) && rels.includes('pivotCacheDefinition1.xml'), rels);
  assert(workbook.indexOf('</sheets>') < workbook.indexOf('<pivotCaches>'), 'after the sheets');
});

test('rels rebuild: a workbook whose pivot cache is linked is left alone', async () => {
  const result = await run('p.xlsx', pivotEntries());
  assert(!codes(result).includes('PIVOT_CACHE_RELINKED'), JSON.stringify(codes(result)));
  eq(result.outcome, 'noProblems', JSON.stringify(codes(result)));
});

test('rels rebuild: pivot tables that name different cache definitions under one id are not relinked', async () => {
  const entries = without(pivotEntries(), 'xl/_rels/workbook.xml.rels').map(([name, content]) => (name === '[Content_Types].xml' ? [name, content.replace('</Types>', `<Override PartName="/xl/pivotCache/pivotCacheDefinition2.xml" ContentType="${SML_TYPE}pivotCacheDefinition+xml"/><Override PartName="/xl/pivotTables/pivotTable2.xml" ContentType="${SML_TYPE}pivotTable+xml"/></Types>`)] : [name, content]));
  const two = [...entries,
    ['xl/pivotCache/pivotCacheDefinition2.xml', entries.find(([name]) => name === 'xl/pivotCache/pivotCacheDefinition1.xml')[1]],
    ['xl/pivotTables/pivotTable2.xml', entries.find(([name]) => name === 'xl/pivotTables/pivotTable1.xml')[1].replace('name="PivotTable1"', 'name="PivotTable2"')],
    ['xl/pivotTables/_rels/pivotTable2.xml.rels', relsText([['rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition2.xml']])]];
  const result = await run('p.xlsx', two);
  assert(!codes(result).includes('PIVOT_CACHE_RELINKED'), JSON.stringify(codes(result)));
});
