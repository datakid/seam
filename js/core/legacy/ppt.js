const RT = {
  document: 1000,
  slide: 1006,
  slideAtom: 1007,
  slidePersist: 1011,
  slideListWithText: 4080,
  headersFooters: 4057,
  headersFootersAtom: 4058,
  cString: 4026,
  documentAtom: 1001,
  textHeader: 3999,
  textChars: 4000,
  textBytes: 4008,
  ppDrawing: 1036,
  userEdit: 4085,
  persistDirectory: 6002,
  cryptSession: 12052,
  clientTextbox: 0xf00d,
  dgContainer: 0xf002,
  spgrContainer: 0xf003,
  spContainer: 0xf004
};

const SLIDE_DESCENT = new Set([RT.ppDrawing, RT.dgContainer, RT.spgrContainer, RT.spContainer, RT.clientTextbox]);
const TITLE_TYPES = new Set([0, 6]);
const MASTER_TITLE_LAYOUT = 2;
const HEADER = 8;

export const PPT_CODES = [
  'PPT_NO_RECORDS',
  'PPT_NO_DOCUMENT',
  'PPT_ENCRYPTED',
  'PPT_TRUNCATED',
  'PPT_RESYNC',
  'PPT_HOLE_SKIPPED',
  'PPT_TEXT_CUT',
  'PPT_SLIDE_LIST_MISSING',
  'PPT_SLIDES_PAIRED_BY_ORDER',
  'PPT_SLIDES_ADDED',
  'PPT_EARLIER_SAVES_IGNORED',
  'PPT_VERSION_95',
  'PPT_READ_ERROR'
];

function plausible(type, ver) {
  if (type >= 1000 && type <= 6100) return true;
  if (type >= 0xf000 && type <= 0xf1ff) return true;
  return ver === 0xf && type >= 0x2000 && type <= 0x3fff;
}

function u16(bytes, at) {
  return bytes[at] | (bytes[at + 1] << 8);
}

function u32(bytes, at) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

function normalize(stream, options) {
  let bytes = null;
  let holes = [];
  if (stream instanceof Uint8Array) bytes = stream;
  else if (stream instanceof ArrayBuffer) bytes = new Uint8Array(stream);
  else if (stream && stream.bytes instanceof Uint8Array) {
    bytes = stream.bytes;
    if (Array.isArray(stream.holes)) holes = stream.holes;
  }
  if (options && Array.isArray(options.holes)) holes = options.holes;
  const clean = holes
    .filter((hole) => Array.isArray(hole) && hole.length === 2 && hole[1] > hole[0])
    .map((hole) => [Math.max(0, hole[0]), hole[1]])
    .sort((a, b) => a[0] - b[0]);
  return { bytes: bytes || new Uint8Array(0), holes: clean };
}

class Reader {
  constructor(bytes, holes) {
    this.bytes = bytes;
    this.holes = holes;
    this.hit = new Set();
    this.resynced = 0;
    this.resyncs = 0;
    this.truncated = 0;
    this.cut = 0;
    this.records = 0;
    this.textAtoms = 0;
    this.characters = 0;
    this.encrypted = false;
    this.latin = new TextDecoder('windows-1252');
    this.wide = new TextDecoder('utf-16le');
  }

  holeIndexAt(position, end) {
    for (let i = 0; i < this.holes.length; i++) {
      const [a, b] = this.holes[i];
      if (a >= end) break;
      if (b > position && a < end) return i;
    }
    return -1;
  }

  header(position, limit) {
    if (position + HEADER > limit) return null;
    const verInstance = u16(this.bytes, position);
    const type = u16(this.bytes, position + 2);
    const length = u32(this.bytes, position + 4);
    const ver = verInstance & 0xf;
    if (!plausible(type, ver)) return null;
    if (ver === 0xf && length < HEADER && length !== 0) return null;
    return { ver, instance: verInstance >> 4, type, length, start: position, data: position + HEADER, end: position + HEADER + length };
  }

  siblings(start, limit, visit) {
    let position = start;
    while (position + HEADER <= limit) {
      const record = this.header(position, limit);
      if (!record) {
        const from = position;
        position++;
        let cut = -1;
        while (position + HEADER <= limit) {
          const found = this.header(position, limit);
          if (found && found.end <= limit) break;
          if (found && cut === -1) cut = position;
          position++;
        }
        if (position + HEADER > limit && cut !== -1) position = cut;
        this.resynced += position - from;
        this.resyncs++;
        const hole = this.holeIndexAt(from, position);
        if (hole !== -1) this.hit.add(hole);
        continue;
      }
      if (record.end > limit) {
        this.truncated += record.end - limit;
        record.end = limit;
      }
      this.records++;
      visit(record);
      position = record.end;
    }
  }

  text(record) {
    let end = record.end;
    const hole = this.holeIndexAt(record.data, record.end);
    if (hole !== -1) {
      this.hit.add(hole);
      const [a] = this.holes[hole];
      if (a > record.data) {
        end = a;
        this.cut++;
      } else {
        return null;
      }
    }
    if (record.end - record.data < (record.length || 0)) this.cut++;
    let slice = this.bytes.subarray(record.data, end);
    const zero = zeroCut(slice, record.type === RT.textChars ? 2 : 1);
    if (zero !== -1) {
      slice = slice.subarray(0, zero);
      this.cut++;
    }
    let value;
    if (record.type === RT.textChars) {
      if (slice.length % 2) slice = slice.subarray(0, slice.length - 1);
      value = this.wide.decode(slice);
    } else {
      value = this.latin.decode(slice);
    }
    value = value.replace(/\u0000/g, '');
    if (zero !== -1 && value === '') return null;
    this.textAtoms++;
    this.characters += value.length;
    return value;
  }
}

function zeroCut(slice, width) {
  const run = width * 8;
  let count = 0;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i] !== 0) {
      count = 0;
      continue;
    }
    count++;
    if (count >= run) {
      const start = i - count + 1;
      return start - (width === 2 ? start % 2 : 0);
    }
  }
  return -1;
}

function paragraphs(value) {
  const parts = value.replace(/\r\n/g, '\r').split('\r');
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

function collectTexts(reader, start, end, onText) {
  let type = 4;
  reader.siblings(start, end, (record) => {
    if (record.type === RT.textHeader && record.end - record.data >= 4) {
      type = u32(reader.bytes, record.data);
    } else if (record.type === RT.textChars || record.type === RT.textBytes) {
      const value = reader.text(record);
      if (value !== null) onText({ type, paragraphs: paragraphs(value) });
      type = 4;
    }
  });
}

const SHOW_DATE = 0x01;
const SHOW_TODAY = 0x02;
const SHOW_HEADER = 0x10;
const SHOW_FOOTER = 0x20;
const TITLE_SLIDE_LAYOUT = 0;

function footerOf(reader, record) {
  const found = { atom: null, strings: [] };
  reader.siblings(record.data, record.end, (child) => {
    if (child.type === RT.headersFootersAtom && child.end - child.data >= 4) found.atom = u32(reader.bytes, child.data);
    else if (child.type === RT.cString && child.instance < 4) {
      const text = new TextDecoder('utf-16le').decode(reader.bytes.subarray(child.data, child.end - ((child.end - child.data) % 2)));
      found.strings[child.instance] = text.replace(/\0.*$/s, '').trim();
    }
  });
  return found;
}

function layoutOf(reader, record) {
  let layout = -1;
  reader.siblings(record.data, record.end, (child) => {
    if (layout === -1 && child.type === RT.slideAtom && child.end - child.data >= 4) layout = u32(reader.bytes, child.data);
  });
  return layout;
}

function footerLines(document, container) {
  const base = document && document.footer ? document.footer : { atom: 0, strings: [] };
  const own = container.footer || { atom: null, strings: [] };
  const atom = own.atom !== null ? own.atom : base.atom || 0;
  const strings = [0, 1, 2].map((i) => (own.strings[i] !== undefined ? own.strings[i] : base.strings[i] || ''));
  const flags = atom >>> 16;
  if (document && document.omitTitle && container.layout === TITLE_SLIDE_LAYOUT) return [];
  const lines = [];
  if (flags & SHOW_HEADER) lines.push(strings[1]);
  if (flags & SHOW_FOOTER) lines.push(strings[2]);
  if (flags & SHOW_DATE && !(flags & SHOW_TODAY)) lines.push(strings[0]);
  return lines.filter((line) => line !== '');
}

function isTitleMaster(reader, record) {
  let layout = -1;
  reader.siblings(record.data, record.end, (child) => {
    if (layout === -1 && child.type === RT.slideAtom && child.end - child.data >= 4) layout = u32(reader.bytes, child.data);
  });
  return layout === MASTER_TITLE_LAYOUT;
}

function slideTexts(reader, record) {
  const texts = [];
  const walk = (start, end) => {
    reader.siblings(start, end, (child) => {
      if (child.type === RT.clientTextbox) collectTexts(reader, child.data, child.end, (text) => texts.push(text));
      else if (child.ver === 0xf && SLIDE_DESCENT.has(child.type)) walk(child.data, child.end);
    });
  };
  walk(record.data, record.end);
  return texts;
}

function persistOffsets(reader) {
  const bytes = reader.bytes;
  const offsets = new Map();
  let docId = null;
  let editAt = -1;
  for (let p = bytes.length - HEADER; p >= 0 && p > bytes.length - 4096; p--) {
    if (u16(bytes, p + 2) === RT.userEdit && (u16(bytes, p) & 0xf) === 0 && u32(bytes, p + 4) >= 28 && p + HEADER + u32(bytes, p + 4) <= bytes.length) {
      editAt = p;
      break;
    }
  }
  const seen = new Set();
  while (editAt >= 0 && !seen.has(editAt)) {
    seen.add(editAt);
    const data = editAt + HEADER;
    if (docId === null && data + 20 <= bytes.length) docId = u32(bytes, data + 16);
    const lastEdit = u32(bytes, data + 8);
    const directory = u32(bytes, data + 12);
    if (directory + HEADER <= bytes.length && u16(bytes, directory + 2) === RT.persistDirectory) {
      const length = u32(bytes, directory + 4);
      const end = Math.min(bytes.length, directory + HEADER + length);
      let at = directory + HEADER;
      while (at + 4 <= end) {
        const packed = u32(bytes, at);
        const first = packed & 0xfffff;
        const count = packed >>> 20;
        at += 4;
        for (let i = 0; i < count && at + 4 <= end; i++, at += 4) {
          if (!offsets.has(first + i)) offsets.set(first + i, u32(bytes, at));
        }
      }
    }
    if (lastEdit === 0 || lastEdit + HEADER > bytes.length || u16(bytes, lastEdit + 2) !== RT.userEdit) break;
    editAt = lastEdit;
  }
  return { offsets, docId };
}

function fromSlideList(reader, record, listed) {
  let current = null;
  let type = 4;
  reader.siblings(record.data, record.end, (child) => {
    if (child.type === RT.slidePersist && child.end - child.data >= 16) {
      current = { persistId: u32(reader.bytes, child.data), texts: [] };
      listed.push(current);
      type = 4;
    } else if (child.type === RT.textHeader && child.end - child.data >= 4) {
      type = u32(reader.bytes, child.data);
    } else if ((child.type === RT.textChars || child.type === RT.textBytes) && current) {
      const value = reader.text(child);
      if (value !== null) current.texts.push({ type, paragraphs: paragraphs(value) });
      type = 4;
    }
  });
}

function assemble(listTexts, boxTexts) {
  const slide = { paragraphs: [] };
  const take = (texts) => {
    for (const text of texts) {
      const lines = text.paragraphs.filter((line, i, all) => !(line === '' && all.length === 1));
      if (TITLE_TYPES.has(text.type) && slide.title === undefined && lines.length > 0) slide.title = lines.join(' ');
      else for (const line of lines) slide.paragraphs.push(line);
    }
  };
  take(listTexts);
  take(boxTexts);
  return slide;
}

export function readPpt(stream, options) {
  const findings = [];
  const input = normalize(stream, options);
  const reader = new Reader(input.bytes, input.holes);
  const stats = { bytes: input.bytes.length, records: 0, slides: 0, textAtoms: 0, characters: 0, skippedBytes: 0 };
  try {
    return read(reader, findings, stats);
  } catch (error) {
    findings.push({ code: 'PPT_READ_ERROR' });
    stats.records = reader.records;
    return { slides: [], findings, stats };
  }
}

function read(reader, findings, stats) {
  const documents = [];
  const containers = [];
  let sawDocument = false;
  reader.siblings(0, reader.bytes.length, (record) => {
    if (record.type === RT.cryptSession) reader.encrypted = true;
    else if (record.type === RT.document && record.ver === 0xf) {
      sawDocument = true;
      const document = { start: record.start, listed: [], footer: null, omitTitle: false };
      documents.push(document);
      reader.siblings(record.data, record.end, (child) => {
        if (child.type === RT.slideListWithText && child.ver === 0xf && child.instance === 0) fromSlideList(reader, child, document.listed);
        else if (child.type === RT.headersFooters && child.ver === 0xf && child.instance === 3) document.footer = footerOf(reader, child);
        else if (child.type === RT.documentAtom && child.end - child.data > 37) document.omitTitle = reader.bytes[child.data + 37] !== 0;
      });
    } else if (record.type === RT.slide && record.ver === 0xf) {
      if (!isTitleMaster(reader, record)) containers.push({ record, texts: null });
    }
  });
  stats.records = reader.records;
  stats.skippedBytes = reader.resynced;
  if (reader.encrypted) {
    findings.push({ code: 'PPT_ENCRYPTED' });
    return { slides: [], findings, stats };
  }
  if (reader.records === 0) {
    findings.push({ code: 'PPT_NO_RECORDS' });
    return { slides: [], findings, stats };
  }
  if (!sawDocument) findings.push({ code: 'PPT_NO_DOCUMENT' });

  const persist = persistOffsets(reader);
  const offsets = persist.offsets;
  let current = documents.length > 0 ? documents[documents.length - 1] : null;
  const named = persist.docId !== null ? documents.find((document) => document.start === offsets.get(persist.docId)) : null;
  if (named) current = named;
  if (documents.length > 1) findings.push({ code: 'PPT_EARLIER_SAVES_IGNORED', n: documents.length - 1 });
  const listed = current ? current.listed : [];
  const latest = new Set(offsets.values());
  const newest = containers.filter((container) => latest.has(container.record.start));
  const live = newest.length > 0 ? newest : containers;

  for (const container of live) {
    container.texts = slideTexts(reader, container.record);
    container.layout = layoutOf(reader, container.record);
    container.footer = null;
    reader.siblings(container.record.data, container.record.end, (child) => {
      if (child.type === RT.headersFooters && child.ver === 0xf) container.footer = footerOf(reader, child);
    });
  }
  const finish = (slide, container) => {
    if (container) slide.paragraphs.push(...footerLines(current, container));
    return slide;
  };

  const slides = [];
  if (listed.length === 0) {
    if (live.length > 0) {
      findings.push({ code: 'PPT_SLIDE_LIST_MISSING', n: live.length });
      for (const container of live) slides.push(finish(assemble([], container.texts), container));
    }
  } else {
    const byOffset = new Map(live.map((container) => [container.record.start, container]));
    const mapped = listed.map((entry) => byOffset.get(offsets.get(entry.persistId)) || null);
    const usable = offsets.size > 0 && mapped.every((container) => container !== null);
    const used = new Set();
    if (usable) {
      listed.forEach((entry, i) => {
        used.add(mapped[i]);
        slides.push(finish(assemble(entry.texts, mapped[i].texts), mapped[i]));
      });
    } else {
      if (live.length > 0) findings.push({ code: 'PPT_SLIDES_PAIRED_BY_ORDER' });
      listed.forEach((entry, i) => {
        const container = live[i] || null;
        if (container) used.add(container);
        slides.push(finish(assemble(entry.texts, container ? container.texts : []), container));
      });
      const extra = live.filter((container) => !used.has(container));
      if (extra.length > 0) {
        findings.push({ code: 'PPT_SLIDES_ADDED', n: extra.length });
        for (const container of extra) slides.push(finish(assemble([], container.texts), container));
      }
    }
  }

  stats.records = reader.records;
  stats.textAtoms = reader.textAtoms;
  stats.characters = reader.characters;
  stats.skippedBytes = reader.resynced;
  stats.slides = slides.length;
  if (reader.resyncs > 0) findings.push({ code: 'PPT_RESYNC', n: reader.resynced, count: reader.resyncs });
  if (reader.truncated > 0) findings.push({ code: 'PPT_TRUNCATED', n: reader.truncated });
  if (reader.cut > 0) findings.push({ code: 'PPT_TEXT_CUT', n: reader.cut });
  if (reader.hit.size > 0) findings.push({ code: 'PPT_HOLE_SKIPPED', n: reader.hit.size });
  return { slides, findings, stats };
}
