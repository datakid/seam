import { zipSync, strToU8 } from '../../../vendor/fflate.module.js';

const NS = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  presentation: 'urn:oasis:names:tc:opendocument:xmlns:presentation:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  manifest: 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0'
};

export const MIME = {
  text: 'application/vnd.oasis.opendocument.text',
  spreadsheet: 'application/vnd.oasis.opendocument.spreadsheet',
  presentation: 'application/vnd.oasis.opendocument.presentation',
  graphics: 'application/vnd.oasis.opendocument.graphics'
};

const DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';
const XMLNS = Object.entries(NS).filter(([k]) => k !== 'manifest').map(([k, v]) => ` xmlns:${k}="${v}"`).join('');

function body(kind, opts) {
  const pic = opts.picture ? '<draw:frame draw:name="Image1" svg:width="2cm" svg:height="2cm"><draw:image xlink:href="Pictures/image1.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>' : '';
  const paras = opts.paragraphs || ['First paragraph of the test document.', 'Second paragraph with more words in it.'];
  if (kind === 'spreadsheet') {
    const rows = (opts.rows || [['Name', 'Value'], ['alpha', '1'], ['beta', '2']]).map((row) => `<table:table-row>${row.map((cell) => `<table:table-cell office:value-type="string"><text:p>${cell}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('');
    return `<office:spreadsheet><table:table table:name="Sheet1">${rows}</table:table></office:spreadsheet>`;
  }
  if (kind === 'presentation') {
    return `<office:presentation><draw:page draw:name="page1" draw:master-page-name="Default"><draw:frame presentation:class="title" svg:width="20cm" svg:height="3cm" svg:x="1cm" svg:y="1cm"><draw:text-box>${paras.map((p) => `<text:p>${p}</text:p>`).join('')}</draw:text-box></draw:frame>${pic}</draw:page></office:presentation>`;
  }
  if (kind === 'graphics') {
    return `<office:drawing><draw:page draw:name="page1" draw:master-page-name="Default"><draw:frame svg:width="10cm" svg:height="3cm" svg:x="1cm" svg:y="1cm"><draw:text-box>${paras.map((p) => `<text:p>${p}</text:p>`).join('')}</draw:text-box></draw:frame>${pic}</draw:page></office:drawing>`;
  }
  return `<office:text>${paras.map((p) => `<text:p text:style-name="Standard">${p}</text:p>`).join('')}${pic ? `<text:p>${pic}</text:p>` : ''}</office:text>`;
}

export function contentXml(kind = 'text', opts = {}) {
  return `${DECL}<office:document-content${XMLNS} office:version="1.2"><office:automatic-styles/><office:body>${body(kind, opts)}</office:body></office:document-content>`;
}

export function stylesXml() {
  const master = '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles>';
  return `${DECL}<office:document-styles${XMLNS} office:version="1.2"><office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles><office:automatic-styles><style:page-layout style:name="pm1"/></office:automatic-styles>${master}</office:document-styles>`;
}

export function metaXml() {
  return `${DECL}<office:document-meta xmlns:office="${NS.office}" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2"><office:meta><meta:generator>seam-test</meta:generator></office:meta></office:document-meta>`;
}

export function manifestXml(mime, files, extra = '') {
  const entries = [` <manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${mime}"/>`];
  for (const [path, type] of files) entries.push(` <manifest:file-entry manifest:full-path="${path}" manifest:media-type="${type}"/>`);
  return `${DECL}<manifest:manifest xmlns:manifest="${NS.manifest}" manifest:version="1.2">\n${entries.join('\n')}${extra}\n</manifest:manifest>\n`;
}

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 13, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0d, 0x0a, 0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

const DATE = new Date(2024, 0, 2, 3, 4, 6);

export function odfEntries(kind = 'text', opts = {}) {
  const mime = opts.mime || MIME[kind];
  const files = [['content.xml', contentXml(kind, opts)], ['styles.xml', stylesXml()], ['meta.xml', metaXml()]];
  if (opts.picture) files.push(['Pictures/image1.png', PNG]);
  if (opts.extra) files.push(...opts.extra);
  const listed = files.map(([path]) => [path, path.endsWith('.png') ? 'image/png' : 'text/xml']);
  const manifest = opts.manifest !== undefined ? opts.manifest : manifestXml(mime, listed, opts.manifestExtra || '');
  const out = [['mimetype', mime]];
  out.push(...files);
  if (manifest !== null) out.push(['META-INF/manifest.xml', manifest]);
  return out;
}

export function packOdf(entries, { compressMimetype = false } = {}) {
  const files = {};
  for (const [name, content] of entries) {
    const data = typeof content === 'string' ? strToU8(content) : content;
    const stored = name === 'mimetype' ? !compressMimetype : name.endsWith('.png');
    files[name] = [data, { level: stored ? 0 : 6, mtime: DATE }];
  }
  return zipSync(files);
}

export function buildOdf(kind = 'text', opts = {}) {
  return packOdf(odfEntries(kind, opts), opts);
}

export function inputFor(bytes, name = 'test.odt', extra = {}) {
  const copy = bytes.slice();
  return { name, size: copy.length, buffer: copy.buffer, ...extra };
}

export function flatXml(kind = 'text', opts = {}) {
  const mime = opts.mime || MIME[kind];
  const bodyOnly = contentXml(kind, opts).match(/<office:body>[\s\S]*<\/office:body>/)[0];
  const body = opts.picture ? bodyOnly.replace(/<draw:image [^>]*\/>/, `<draw:image><office:binary-data>${Buffer.from(PNG).toString('base64').repeat(40)}</office:binary-data></draw:image>`) : bodyOnly;
  const header = opts.header ? `<style:header><text:p>${opts.header}</text:p></style:header>` : '';
  const master = `<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1">${header}</style:master-page></office:master-styles>`;
  const mimeAttr = opts.mimeAttr === undefined ? ` office:mimetype="${mime}"` : opts.mimeAttr;
  return `${DECL}<office:document${XMLNS} xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2"${mimeAttr}><office:meta><meta:generator>seam-test</meta:generator></office:meta><office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles><office:automatic-styles><style:page-layout style:name="pm1"/></office:automatic-styles>${master}${body}</office:document>`;
}

export function buildFlat(kind = 'text', opts = {}) {
  return strToU8(flatXml(kind, opts));
}
