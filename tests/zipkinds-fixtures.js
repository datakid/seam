import { pack, randomBytes } from './fixtures.js';

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CORE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties';
const THUMB_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail';
const VISIO_REL = 'http://schemas.microsoft.com/visio/2010/relationships';
const RELS_CT = 'application/vnd.openxmlformats-package.relationships+xml';
const CORE_CT = 'application/vnd.openxmlformats-package.core-properties+xml';
const APP_CT = 'application/vnd.openxmlformats-officedocument.extended-properties+xml';
const THEME_CT = 'application/vnd.openxmlformats-officedocument.theme+xml';

const types = (defaults, overrides) =>
  `${DECL}<Types xmlns="${TYPES}">${defaults.map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`).join('')}${overrides.map(([name, type]) => `<Override PartName="/${name}" ContentType="${type}"/>`).join('')}</Types>`;

const rels = (list) => `${DECL}<Relationships xmlns="${PKG}">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

const CORE = `${DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Fixture</dc:title></cp:coreProperties>`;
const APP = `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Fixture</Application></Properties>`;
const THEME = `${DECL}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Fixture"/>`;

export const XLSB_TYPE = 'application/vnd.ms-excel.sheet.binary.macroEnabled.main';

export function xlsbEntries() {
  return [
    ['[Content_Types].xml', types([['bin', XLSB_TYPE], ['rels', RELS_CT], ['xml', 'application/xml']], [
      ['xl/worksheets/sheet1.bin', 'application/vnd.ms-excel.worksheet'],
      ['xl/worksheets/binaryIndex1.bin', 'application/vnd.ms-excel.binIndexWs'],
      ['xl/sharedStrings.bin', 'application/vnd.ms-excel.sharedStrings'],
      ['xl/styles.bin', 'application/vnd.ms-excel.styles'],
      ['xl/theme/theme1.xml', THEME_CT],
      ['docProps/core.xml', CORE_CT],
      ['docProps/app.xml', APP_CT]
    ])],
    ['_rels/.rels', rels([['rId3', `${OFFICE}/extended-properties`, 'docProps/app.xml'], ['rId2', CORE_REL, 'docProps/core.xml'], ['rId1', `${OFFICE}/officeDocument`, 'xl/workbook.bin']])],
    ['xl/_rels/workbook.bin.rels', rels([['rId1', `${OFFICE}/worksheet`, 'worksheets/sheet1.bin'], ['rId2', `${OFFICE}/theme`, 'theme/theme1.xml'], ['rId3', `${OFFICE}/styles`, 'styles.bin'], ['rId4', `${OFFICE}/sharedStrings`, 'sharedStrings.bin']])],
    ['xl/workbook.bin', randomBytes(11, 230)],
    ['xl/worksheets/sheet1.bin', randomBytes(12, 900)],
    ['xl/worksheets/binaryIndex1.bin', randomBytes(13, 40)],
    ['xl/sharedStrings.bin', randomBytes(14, 700)],
    ['xl/styles.bin', randomBytes(15, 1500)],
    ['xl/theme/theme1.xml', THEME],
    ['docProps/core.xml', CORE],
    ['docProps/app.xml', APP]
  ];
}

export const VISIO_TYPES = {
  vsdx: 'application/vnd.ms-visio.drawing.main+xml',
  vsdm: 'application/vnd.ms-visio.drawing.macroEnabled.main+xml',
  vssx: 'application/vnd.ms-visio.stencil.main+xml',
  vssm: 'application/vnd.ms-visio.stencil.macroEnabled.main+xml',
  vstx: 'application/vnd.ms-visio.template.main+xml',
  vstm: 'application/vnd.ms-visio.template.macroEnabled.main+xml'
};

const V = 'application/vnd.ms-visio.';
const VISIO_NS = 'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

export function visioEntries(key = 'vsdx') {
  return [
    ['[Content_Types].xml', types([['emf', 'image/x-emf'], ['rels', RELS_CT], ['xml', 'application/xml']], [
      ['visio/document.xml', VISIO_TYPES[key]],
      ['docProps/core.xml', CORE_CT],
      ['docProps/app.xml', APP_CT],
      ['visio/masters/masters.xml', `${V}masters+xml`],
      ['visio/masters/master1.xml', `${V}master+xml`],
      ['visio/pages/pages.xml', `${V}pages+xml`],
      ['visio/pages/page1.xml', `${V}page+xml`],
      ['visio/windows.xml', `${V}windows+xml`],
      ['visio/theme/theme1.xml', THEME_CT]
    ])],
    ['_rels/.rels', rels([['rId3', CORE_REL, 'docProps/core.xml'], ['rId2', THUMB_REL, 'docProps/thumbnail.emf'], ['rId1', `${VISIO_REL}/document`, 'visio/document.xml'], ['rId4', `${OFFICE}/extended-properties`, 'docProps/app.xml']])],
    ['visio/_rels/document.xml.rels', rels([['rId1', `${VISIO_REL}/masters`, 'masters/masters.xml'], ['rId2', `${VISIO_REL}/pages`, 'pages/pages.xml'], ['rId3', `${VISIO_REL}/windows`, 'windows.xml'], ['rId4', `${OFFICE}/theme`, 'theme/theme1.xml']])],
    ['visio/masters/_rels/masters.xml.rels', rels([['rId1', `${VISIO_REL}/master`, 'master1.xml']])],
    ['visio/pages/_rels/pages.xml.rels', rels([['rId1', `${VISIO_REL}/page`, 'page1.xml']])],
    ['visio/document.xml', `${DECL}<VisioDocument ${VISIO_NS}><DocumentSettings/></VisioDocument>`],
    ['visio/masters/masters.xml', `${DECL}<Masters ${VISIO_NS}><Master ID="1"><Rel r:id="rId1"/></Master></Masters>`],
    ['visio/masters/master1.xml', `${DECL}<MasterContents ${VISIO_NS}><Shapes><Shape ID="1" Type="Shape"/></Shapes></MasterContents>`],
    ['visio/pages/pages.xml', `${DECL}<Pages ${VISIO_NS}><Page ID="0" Name="Page-1"><Rel r:id="rId1"/></Page></Pages>`],
    ['visio/pages/page1.xml', `${DECL}<PageContents ${VISIO_NS}><Shapes><Shape ID="1" Type="Shape"><Text>Box</Text></Shape></Shapes></PageContents>`],
    ['visio/windows.xml', `${DECL}<Windows ${VISIO_NS}/>`],
    ['visio/theme/theme1.xml', THEME],
    ['docProps/core.xml', CORE],
    ['docProps/app.xml', APP],
    ['docProps/thumbnail.emf', randomBytes(21, 300)]
  ];
}

export function xlsb() {
  return pack(xlsbEntries());
}

export function visio(key = 'vsdx') {
  return pack(visioEntries(key));
}
