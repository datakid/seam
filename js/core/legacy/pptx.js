import { CT_MAIN, CT_NS, PKG_REL_NS, REL_OFFICE_DOC, REL_BASE } from '../constants.js';
import { writeZip } from '../zip-write.js';
import { encodeUtf8 } from '../xml-clean.js';
import { escapeText } from '../xml-repair.js';

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const PML = 'application/vnd.openxmlformats-officedocument.presentationml.';
const REL_RELS = 'application/vnd.openxmlformats-package.relationships+xml';
const THEME_CT = 'application/vnd.openxmlformats-officedocument.theme+xml';
const DECLARATIONS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function lines(text) {
  return String(text).replace(LONE_SURROGATE, '').replace(/\r\n?|\n|\u000B/g, '\n').replace(CONTROL, '').split('\n');
}

function paragraph(text) {
  const parts = lines(text);
  const runs = [];
  parts.forEach((part, index) => {
    if (index > 0) runs.push('<a:br><a:rPr lang="en-US"/></a:br>');
    if (part !== '') runs.push(`<a:r><a:rPr lang="en-US"/><a:t>${escapeText(part)}</a:t></a:r>`);
  });
  return runs.length === 0 ? '<a:p><a:endParaRPr lang="en-US"/></a:p>' : `<a:p>${runs.join('')}</a:p>`;
}

function textBody(items) {
  return `<p:txBody><a:bodyPr/><a:lstStyle/>${items.map(paragraph).join('')}</p:txBody>`;
}

function placeholder(id, name, ph, items) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr/>${textBody(items)}</p:sp>`;
}

function masterShape(id, name, ph, x, y, cx, cy, prompt) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${prompt}</a:t></a:r></a:p></p:txBody></p:sp>`;
}

function slideXml(slide) {
  const shapes = [];
  const title = typeof slide.title === 'string' && slide.title !== '' ? slide.title : null;
  const body = Array.isArray(slide.paragraphs) ? slide.paragraphs.map((item) => String(item)) : [];
  if (title !== null) shapes.push(placeholder(2, 'Title 1', 'type="title"', [title]));
  if (body.length > 0) shapes.push(placeholder(3, 'Content 2', 'idx="1"', body));
  return `${DECL}<p:sld ${DECLARATIONS}><p:cSld><p:spTree>${GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export function masterXml() {
  const title = masterShape(2, 'Title Placeholder 1', 'type="title"', 457200, 274638, 8229600, 1143000, 'Click to edit Master title style');
  const body = masterShape(3, 'Text Placeholder 2', 'type="body" idx="1"', 457200, 1600200, 8229600, 4525963, 'Click to edit Master text styles');
  const level = (size, extra) => `<a:lvl1pPr ${extra}><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr>`;
  const bodyLevel = '<a:lvl1pPr marL="342900" indent="-342900" algn="l"><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/><a:defRPr sz="3200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>';
  return `${DECL}<p:sldMaster ${DECLARATIONS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}${title}${body}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(4400, 'algn="ctr"')}</p:titleStyle><p:bodyStyle>${bodyLevel}</p:bodyStyle><p:otherStyle>${level(1800, 'algn="l"')}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

export function layoutXml() {
  const title = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master title style</a:t></a:r></a:p></p:txBody></p:sp>';
  const body = '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp>';
  return `${DECL}<p:sldLayout ${DECLARATIONS} type="obj" preserve="1"><p:cSld name="Title and Content"><p:spTree>${GROUP}${title}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

export function themeXml() {
  const colors = [['dk2', '1F497D'], ['lt2', 'EEECE1'], ['accent1', '4F81BD'], ['accent2', 'C0504D'], ['accent3', '9BBB59'], ['accent4', '8064A2'], ['accent5', '4BACC6'], ['accent6', 'F79646'], ['hlink', '0000FF'], ['folHlink', '800080']];
  const scheme = colors.map(([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`).join('');
  const font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525">${fill}</a:ln>`;
  return `${DECL}<a:theme xmlns:a="${NS_A}" name="Seam"><a:themeElements><a:clrScheme name="Seam"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>${scheme}</a:clrScheme><a:fontScheme name="Seam"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Seam"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

function contentTypes(overrides) {
  const items = overrides.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('');
  return `${DECL}<Types xmlns="${CT_NS}"><Default Extension="rels" ContentType="${REL_RELS}"/><Default Extension="xml" ContentType="application/xml"/>${items}</Types>`;
}

function relationships(list) {
  const items = list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('');
  return `${DECL}<Relationships xmlns="${PKG_REL_NS}">${items}</Relationships>`;
}

export function buildPptx(slides) {
  const list = Array.isArray(slides) && slides.length > 0 ? slides : [{ paragraphs: [] }];
  const overrides = [
    ['/ppt/presentation.xml', CT_MAIN.pptx],
    ['/ppt/slideMasters/slideMaster1.xml', `${PML}slideMaster+xml`],
    ['/ppt/slideLayouts/slideLayout1.xml', `${PML}slideLayout+xml`],
    ['/ppt/theme/theme1.xml', THEME_CT]
  ];
  const presentationRels = [['rId1', `${REL_BASE}slideMaster`, 'slideMasters/slideMaster1.xml']];
  const entries = [];
  const ids = [];
  list.forEach((slide, index) => {
    const n = index + 1;
    overrides.push([`/ppt/slides/slide${n}.xml`, `${PML}slide+xml`]);
    presentationRels.push([`rId${n + 1}`, `${REL_BASE}slide`, `slides/slide${n}.xml`]);
    ids.push(`<p:sldId id="${255 + n}" r:id="rId${n + 1}"/>`);
    entries.push([`ppt/slides/slide${n}.xml`, slideXml(slide)]);
    entries.push([`ppt/slides/_rels/slide${n}.xml.rels`, relationships([['rId1', `${REL_BASE}slideLayout`, '../slideLayouts/slideLayout1.xml']])]);
  });
  presentationRels.push([`rId${list.length + 2}`, `${REL_BASE}theme`, 'theme/theme1.xml']);
  const presentation = `${DECL}<p:presentation ${DECLARATIONS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids.join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000" type="screen4x3"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const all = [
    ['[Content_Types].xml', contentTypes(overrides)],
    ['_rels/.rels', relationships([['rId1', REL_OFFICE_DOC, 'ppt/presentation.xml']])],
    ['ppt/presentation.xml', presentation],
    ['ppt/_rels/presentation.xml.rels', relationships(presentationRels)],
    ['ppt/slideMasters/slideMaster1.xml', masterXml()],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', relationships([['rId1', `${REL_BASE}slideLayout`, '../slideLayouts/slideLayout1.xml'], ['rId2', `${REL_BASE}theme`, '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', layoutXml()],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', relationships([['rId1', `${REL_BASE}slideMaster`, '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', themeXml()],
    ...entries
  ];
  const now = new Date();
  return writeZip(all.map(([name, text]) => ({ name, data: encodeUtf8(text), mtime: now })));
}
