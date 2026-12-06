import { deflateSync } from '../../vendor/fflate.module.js';
import { crc32 } from '../../js/core/crc32.js';

const encoder = new TextEncoder();

function u16(value) {
  return Uint8Array.of(value & 255, (value >>> 8) & 255);
}

function u32(value) {
  return Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
}

function u64(value) {
  return Uint8Array.of(...u32(value), ...u32(Math.floor(value / 4294967296)));
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function extraField(id, data) {
  return join([u16(id), u16(data.length), data]);
}

export function buildZip(entries, options = {}) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (bytes) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const time = options.time ?? 0x6000;
  const date = options.date ?? 0x5a21;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const raw = entry.data ?? new Uint8Array(0);
    const method = entry.dir ? 0 : entry.method ?? 8;
    const body = method === 8 ? deflateSync(raw) : raw;
    const crc = entry.dir ? 0 : crc32(raw);
    const flags = (entry.descriptor ? 8 : 0) | (entry.utf8 ? 0x800 : 0);
    const localExtra = entry.zip64 ? join([entry.localExtra ?? new Uint8Array(0), extraField(1, join([u64(raw.length), u64(body.length)]))]) : entry.localExtra ?? new Uint8Array(0);
    const centralExtra = entry.zip64 ? join([entry.centralExtra ?? new Uint8Array(0), extraField(1, join([u64(raw.length), u64(body.length)]))]) : entry.centralExtra ?? new Uint8Array(0);
    const needed = entry.zip64 ? 45 : method === 8 ? 20 : 10;
    const sizes = entry.descriptor ? [u32(0), u32(0), u32(0)] : entry.zip64 ? [u32(crc), u32(0xffffffff), u32(0xffffffff)] : [u32(crc), u32(body.length), u32(raw.length)];
    const lho = offset;
    push(join([u32(0x04034b50), u16(needed), u16(flags), u16(method), u16(entry.time ?? time), u16(entry.date ?? date), ...sizes, u16(name.length), u16(localExtra.length), name, localExtra]));
    push(body);
    if (entry.descriptor) {
      const sizesAfter = entry.descriptor === 'zip64' ? [u64(body.length), u64(raw.length)] : [u32(body.length), u32(raw.length)];
      push(join([...(entry.descriptor === 'bare' ? [] : [u32(0x08074b50)]), u32(crc), ...sizesAfter]));
    }
    const comment = encoder.encode(entry.comment ?? '');
    central.push(
      join([
        u32(0x02014b50),
        u16(options.madeBy ?? 20),
        u16(needed),
        u16(flags),
        u16(method),
        u16(entry.time ?? time),
        u16(entry.date ?? date),
        u32(crc),
        entry.zip64 ? u32(0xffffffff) : u32(body.length),
        entry.zip64 ? u32(0xffffffff) : u32(raw.length),
        u16(name.length),
        u16(centralExtra.length),
        u16(comment.length),
        u16(0),
        u16(0),
        u32(entry.dir ? 0x10 : 0),
        u32(lho),
        name,
        centralExtra,
        comment
      ])
    );
  }
  const directory = join(central);
  const directoryAt = offset;
  push(directory);
  const comment = encoder.encode(options.comment ?? '');
  if (options.zip64End) {
    const recordAt = offset;
    push(join([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(entries.length), u64(entries.length), u64(directory.length), u64(directoryAt)]));
    push(join([u32(0x07064b50), u32(0), u64(recordAt), u32(1)]));
    push(join([u32(0x06054b50), u16(0xffff), u16(0xffff), u16(0xffff), u16(0xffff), u32(0xffffffff), u32(0xffffffff), u16(comment.length), comment]));
  } else {
    push(join([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(directory.length), u32(directoryAt), u16(comment.length), comment]));
  }
  return join(chunks);
}

const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function wordParts() {
  const text = (value) => encoder.encode(value);
  return [
    ['[Content_Types].xml', text(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`)],
    ['_rels/.rels', text(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`)],
    ['word/document.xml', text(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${NS}"><w:body>${'<w:p><w:r><w:t>Seam keeps healthy files as they are.</w:t></w:r></w:p>'.repeat(40)}</w:body></w:document>`)],
    ['word/_rels/document.xml.rels', text(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/></Relationships>`)],
    ['word/styles.xml', text(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${NS}"/>`)]
  ];
}
