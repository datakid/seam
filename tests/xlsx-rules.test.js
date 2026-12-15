import { test, assert, eq, env } from './harness.js';
import { xlsxEntries, pack } from './fixtures.js';
import { runPipeline } from '../js/core/pipeline.js';
import { TIER_CONTENT } from '../js/core/tiers.js';
import { unzipSync, strFromU8 } from '../vendor/fflate.module.js';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SML = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

async function run(name, bytes) {
  const copyOf = bytes.slice();
  return runPipeline({ name, size: copyOf.length, buffer: copyOf.buffer }, env);
}

function files(result) {
  const out = result.output.bytes instanceof Uint8Array ? result.output.bytes : new Uint8Array(result.output.bytes);
  const zipped = unzipSync(out);
  return Object.fromEntries(Object.keys(zipped).map((name) => [name, strFromU8(zipped[name])]));
}

function edit(entries, name, change) {
  return entries.map(([entry, content]) => (entry === name ? [entry, change(content)] : [entry, content]));
}

function withDanglingRelationship(entries) {
  return edit(entries, 'xl/_rels/workbook.xml.rels', (t) => t.replace('</Relationships>', `<Relationship Id="rId99" Type="${R}/image" Target="media/missing.png"/></Relationships>`));
}

function withBrokenFormats() {
  let entries = xlsxEntries();
  entries = edit(entries, 'xl/styles.xml', (t) => t.replace('<cellXfs count="1"><xf numFmtId="0" fontId="0"', '<cellXfs count="1"><xf numFmtId="0" fontId="9"').replace('</styleSheet>', '<dxfs count="1"><dxf/></dxfs></styleSheet>'));
  entries = edit(entries, 'xl/worksheets/sheet2.xml', (t) => t
    .replace('<c r="A2" t="s"><v>4</v></c>', '<c r="A2" t="s"><v>99</v></c>')
    .replace('</sheetData>', `</sheetData><conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="7" priority="1" operator="equal"><formula>1</formula></cfRule></conditionalFormatting><tableParts count="1"><tablePart xmlns:r="${R}" r:id="rId1"/></tableParts>`));
  entries = edit(entries, '[Content_Types].xml', (t) => t.replace('</Types>', `<Override PartName="/xl/tables/table1.xml" ContentType="${SML}table+xml"/></Types>`));
  entries.push(['xl/worksheets/_rels/sheet2.xml.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/table" Target="../tables/table1.xml"/></Relationships>`]);
  entries.push(['xl/tables/table1.xml', `${DECL}<table xmlns="${S}" id="1" name="T" displayName="T" ref="A1:A2" headerRowDxfId="4"><tableColumns count="1"><tableColumn id="1" name="A" dataDxfId="5"/></tableColumns></table>`]);
  return entries;
}

function withOrphanPivot() {
  let entries = xlsxEntries();
  entries = edit(entries, 'xl/worksheets/sheet2.xml', (t) => t.replace('<c r="A2" t="s"><v>4</v></c>', '<c r="A2" t="s"><v>99</v></c>'));
  entries = edit(entries, '[Content_Types].xml', (t) => t.replace('</Types>', `<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="${SML}pivotTable+xml"/></Types>`));
  entries.push(['xl/worksheets/_rels/sheet2.xml.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>`]);
  entries.push(['xl/pivotTables/pivotTable1.xml', `${DECL}<pivotTableDefinition xmlns="${S}" name="P" cacheId="1"/>`]);
  entries.push(['xl/pivotTables/_rels/pivotTable1.xml.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>`]);
  return entries;
}

test('xlsx rules: style, font, format and table references past the end of their lists are cleared', async () => {
  const result = await run('book.xlsx', pack(withBrokenFormats()));
  assert(result.output, 'output produced');
  const out = files(result);
  const found = result.findings.filter((f) => f.code === 'XLSX_STYLE_INDEX_CLEARED');
  eq(found.length, 3, 'styles, sheet and table are reported');
  assert(!out['xl/worksheets/sheet2.xml'].includes('dxfId="7"'), 'conditional format reference removed');
  assert(!out['xl/tables/table1.xml'].includes('DxfId'), 'table format references removed');
  assert(!out['xl/styles.xml'].includes('fontId="9"'), 'font reference removed');
  assert(out['xl/styles.xml'].includes('borderId="0"') && out['xl/styles.xml'].includes('xfId="0"'), 'in-range attributes kept');
});

test('xlsx rules: references inside their lists are kept', async () => {
  let entries = withBrokenFormats();
  entries = edit(entries, 'xl/worksheets/sheet2.xml', (t) => t.replace('dxfId="7"', 'dxfId="0"'));
  entries = edit(entries, 'xl/tables/table1.xml', (t) => t.replace('headerRowDxfId="4"', 'headerRowDxfId="0"').replace('dataDxfId="5"', 'dataDxfId="0"'));
  const result = await run('book.xlsx', pack(entries));
  const out = files(result);
  assert(out['xl/worksheets/sheet2.xml'].includes('dxfId="0"'), 'valid conditional format reference kept');
  assert(out['xl/tables/table1.xml'].includes('headerRowDxfId="0"') && out['xl/tables/table1.xml'].includes('dataDxfId="0"'), 'valid table references kept');
});

test('xlsx rules: the cleaned output is stable', async () => {
  const first = await run('book.xlsx', pack(withBrokenFormats()));
  const out = first.output.bytes instanceof Uint8Array ? first.output.bytes : new Uint8Array(first.output.bytes);
  const second = await run('book.xlsx', out);
  eq(second.outcome, 'noProblems');
});

test('xlsx rules: a pivot table whose cache is gone is removed with its relationships', async () => {
  const result = await run('book.xlsx', pack(withOrphanPivot()));
  assert(result.output, 'output produced');
  const out = files(result);
  assert(!Object.keys(out).some((name) => name.toLowerCase().includes('pivottable')), 'no pivot table part left');
  assert(!out['xl/worksheets/_rels/sheet2.xml.rels'] || !out['xl/worksheets/_rels/sheet2.xml.rels'].includes('pivotTable'), 'no relationship to it left');
  assert(!out['[Content_Types].xml'].includes('pivotTable'), 'no override for it left');
  const removed = result.findings.find((f) => f.code === 'XLSX_PIVOT_REMOVED');
  assert(removed && removed.data.n === 1, 'one pivot table reported');
});

function withBrokenMetadata() {
  let entries = withOrphanPivot();
  entries.push(['xl/pivotCache/pivotCacheDefinition1.xml', `${DECL}<pivotCacheDefinition xmlns="${S}"/>`]);
  entries = edit(entries, '[Content_Types].xml', (t) => t.replace('</Types>', `<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="${SML}pivotCacheDefinition+xml"/><Override PartName="/xl/metadata.xml" ContentType="${SML}sheetMetadata+xml"/></Types>`));
  entries = edit(entries, 'xl/pivotTables/pivotTable1.xml', (t) => t.replace('cacheId="1"/>', 'cacheId="1"><formats count="2"><format action="formatting" dxfId="5"><pivotArea/></format><format action="formatting"><pivotArea/></format></formats></pivotTableDefinition>'));
  entries = edit(entries, 'xl/_rels/workbook.xml.rels', (t) => t.replace('</Relationships>', `<Relationship Id="rId8" Type="${R}/sheetMetadata" Target="metadata.xml"/></Relationships>`));
  entries.push(['xl/metadata.xml', `${DECL}<metadata xmlns="${S}"><valueMetadata count="2"><bk><rc t="1" v="0"/></bk><bk><rc t="1" v="1"/></bk></valueMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`]);
  return edit(entries, 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="A2"><v>10</v></c>', '<c r="A2" vm="2" cm="1"><v>10</v></c>').replace('<c r="B2"><v>20</v></c>', '<c r="B2" vm="3" cm="2"><v>20</v></c>'));
}

test('xlsx rules: cell metadata indexes past the metadata part and pivot formats past the format list are cleared, the ones inside are kept', async () => {
  const result = await run('book.xlsx', pack(withBrokenMetadata()));
  const out = files(result);
  assert(out['xl/worksheets/sheet1.xml'].includes('<c r="A2" vm="2" cm="1">'), 'indexes inside the lists kept');
  assert(out['xl/worksheets/sheet1.xml'].includes('<c r="B2"><v>20</v></c>'), 'indexes past the lists removed');
  assert(!out['xl/pivotTables/pivotTable1.xml'].includes('dxfId'), 'pivot format reference removed');
  const metadata = result.findings.filter((f) => f.code === 'XLSX_METADATA_INDEX_CLEARED');
  assert(metadata.length === 1 && metadata[0].data.n === 2 && metadata[0].part === 'xl/worksheets/sheet1.xml', JSON.stringify(metadata));
  const formats = result.findings.filter((f) => f.code === 'XLSX_STYLE_INDEX_CLEARED' && f.part === 'xl/pivotTables/pivotTable1.xml');
  assert(formats.length === 1 && formats[0].data.n === 1, 'one pivot format reported');
  const second = await run('book.xlsx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('xlsx rules: a cell metadata index is cleared when the workbook has no metadata part at all', async () => {
  const entries = withDanglingRelationship(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('<c r="A2"><v>10</v></c>', '<c r="A2" vm="1"><v>10</v></c>')));
  const result = await run('book.xlsx', pack(entries));
  assert(files(result)['xl/worksheets/sheet1.xml'].includes('<c r="A2"><v>10</v></c>'), 'index removed');
  assert(result.findings.some((f) => f.code === 'XLSX_METADATA_INDEX_CLEARED'), 'reported');
});

test('xlsx rules: a pivot table with its cache present is kept', async () => {
  let entries = withOrphanPivot();
  entries.push(['xl/pivotCache/pivotCacheDefinition1.xml', `${DECL}<pivotCacheDefinition xmlns="${S}"/>`]);
  entries = edit(entries, '[Content_Types].xml', (t) => t.replace('</Types>', `<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="${SML}pivotCacheDefinition+xml"/></Types>`));
  const result = await run('book.xlsx', pack(entries));
  const out = files(result);
  assert(Object.keys(out).includes('xl/pivotTables/pivotTable1.xml'), 'pivot table kept');
  assert(!result.findings.some((f) => f.code === 'XLSX_PIVOT_REMOVED'), 'not reported');
});

test('xlsx rules: the family check is dirty for a workbook that still has an orphan pivot table or an index past its list, and clean once they are gone', async () => {
  const { checkRunner } = await import('../js/core/tiers.js');
  const check = checkRunner('familyRules');
  const sheet = (text) => ({ text, isXml: true });
  const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
  const { parseTree } = await import('../js/core/xml-repair.js');
  const build = (cellStyle) => {
    const parts = new Map([
      ['xl/workbook.xml', { name: 'xl/workbook.xml', text: '<workbook/>', isXml: true }],
      ['xl/_rels/workbook.xml.rels', { name: 'xl/_rels/workbook.xml.rels', text: rels, isXml: true }],
      ['xl/styles.xml', { name: 'xl/styles.xml', text: '<styleSheet xmlns="' + S + '"><cellXfs count="1"><xf/></cellXfs></styleSheet>', isXml: true }],
      ['xl/worksheets/sheet1.xml', { name: 'xl/worksheets/sheet1.xml', ...sheet('<worksheet xmlns="' + S + '"><sheetData><row r="1"><c r="A1" s="' + cellStyle + '"/></row></sheetData></worksheet>') }]
    ]);
    const names = Array.from(parts.keys());
    const trees = new Map();
    for (const [name, part] of parts) trees.set(name, parseTree(part.text));
    return {
      family: 'xlsx',
      main: 'xl/workbook.xml',
      parts,
      trees,
      dirty: new Set(),
      changed: false,
      findings: [],
      index: { names: () => names.slice(), has: (n) => names.some((x) => x.toLowerCase() === n.toLowerCase()), canonical: (n) => names.find((x) => x.toLowerCase() === n.toLowerCase()) || null }
    };
  };
  assert(check(build(0)), 'a style inside the list is clean');
  assert(!check(build(4)), 'a style past the end of the list is dirty');
});

test('xlsx rules: a phonetic setting that points at a font past the end of the font list is removed', async () => {
  const entries = withDanglingRelationship(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('</sheetData>', '</sheetData><phoneticPr fontId="9" type="noConversion"/>')));
  const result = await run('Book.xlsx', pack(entries));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  const out = files(result);
  assert(!out['xl/worksheets/sheet1.xml'].includes('phoneticPr'), 'element removed');
  const found = result.findings.filter((f) => f.code === 'XLSX_STYLE_INDEX_CLEARED' && f.part === 'xl/worksheets/sheet1.xml');
  assert(found.length === 1 && found[0].data.n === 1, 'reported once on the sheet');
  const second = await run('Book.xlsx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});

test('xlsx rules: a phonetic setting that points at an existing font is kept', async () => {
  const entries = withDanglingRelationship(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('</sheetData>', '</sheetData><phoneticPr fontId="0" type="noConversion"/>')));
  const result = await run('Book.xlsx', pack(entries));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  assert(files(result)['xl/worksheets/sheet1.xml'].includes('phoneticPr'), 'element kept');
  assert(!result.findings.some((f) => f.code === 'XLSX_STYLE_INDEX_CLEARED'), 'nothing cleared');
});

test('xlsx rules: a phonetic setting is removed when the styles part is gone, so no font exists', async () => {
  const entries = withDanglingRelationship(edit(xlsxEntries(), 'xl/worksheets/sheet1.xml', (t) => t.replace('</sheetData>', '</sheetData><phoneticPr fontId="0" type="noConversion"/>'))).filter(([name]) => name !== 'xl/styles.xml');
  const result = await run('Book.xlsx', pack(entries));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  const out = files(result);
  assert(!out['xl/styles.xml'], 'styles part is gone');
  assert(!out['xl/worksheets/sheet1.xml'].includes('phoneticPr'), 'phonetic setting removed');
});

function withLostChart(entries) {
  const chartsheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>';
  const own = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/drawing" Target="../drawings/drawing9.xml"/></Relationships>`;
  const edited = entries.map(([name, content]) => {
    if (name === 'xl/workbook.xml') return [name, content.replace('</sheets>', '<sheet name="Chart1" sheetId="9" r:id="rId9"/></sheets>')];
    if (name === 'xl/_rels/workbook.xml.rels') return [name, content.replace('</Relationships>', `<Relationship Id="rId9" Type="${R}/chartsheet" Target="chartsheets/sheet9.xml"/></Relationships>`)];
    if (name === '[Content_Types].xml') return [name, content.replace('</Types>', '<Override PartName="/xl/chartsheets/sheet9.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml"/></Types>')];
    return [name, content];
  });
  return [...edited, ['xl/chartsheets/sheet9.xml', chartsheet], ['xl/chartsheets/_rels/sheet9.xml.rels', own]];
}

test('xlsx rules: a chartsheet whose chart is gone is removed with its workbook entry', async () => {
  const result = await run('Book.xlsx', pack(withLostChart(xlsxEntries())));
  assert(result.outcome === 'repaired' || result.outcome === 'partial', `outcome ${result.outcome}`);
  const out = files(result);
  assert(!out['xl/chartsheets/sheet9.xml'] && !out['xl/chartsheets/_rels/sheet9.xml.rels'], 'chartsheet and its relationships removed');
  assert(!out['xl/workbook.xml'].includes('Chart1') && !out['xl/_rels/workbook.xml.rels'].includes('chartsheet'), 'workbook entry and relationship removed');
  assert(!out['[Content_Types].xml'].includes('chartsheets/sheet9'), 'content type removed');
  assert(result.findings.some((f) => f.code === 'XLSX_SHEET_REMOVED'), 'reported');
  const second = await run('Book.xlsx', new Uint8Array(result.output.bytes));
  eq(second.outcome, 'noProblems');
});
