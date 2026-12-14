export function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function record(ver, instance, type, data) {
  const out = new Uint8Array(8 + data.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, (instance << 4) | ver, true);
  view.setUint16(2, type, true);
  view.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

export const atom = (type, data, instance = 0) => record(0, instance, type, data);
export const container = (type, children, instance = 0) => record(0xf, instance, type, concat(children));
export const u32 = (...values) => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value, true));
  return out;
};
export const chars = (text) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return atom(4000, out);
};
export const latin = (bytes) => atom(4008, Uint8Array.from(bytes));
export const header = (kind) => atom(3999, u32(kind));
export const persist = (id, slideId) => atom(1011, u32(id, 0, 0, slideId, 0));
export const textBox = (kind, text) => container(0xf00d, [header(kind), chars(text)]);
export const drawing = (...boxes) => container(1036, [container(0xf002, [container(0xf003, boxes.map((box) => container(0xf004, [box])))])]);
export const slideContainer = (...boxes) => container(1006, [atom(1007, new Uint8Array(24)), drawing(...boxes)]);

export const titleMasterContainer = (...boxes) => {
  const slideAtom = new Uint8Array(24);
  slideAtom[0] = 2;
  return container(1006, [atom(1007, slideAtom), drawing(...boxes)]);
};

export function build({ list, slides, order, directory = true, documentExtra = [], documentAtom = new Uint8Array(40) }) {
  const document = container(1000, [atom(1001, documentAtom), ...documentExtra, container(4080, list, 0), container(4080, [persist(9, 9), header(0), chars('MASTER TEXT')], 1), container(4080, [persist(8, 8), header(2), chars('NOTES TEXT')], 2)]);
  const parts = [document];
  const offsets = new Map();
  let at = document.length;
  slides.forEach((slide, index) => {
    offsets.set(order ? order[index] : index + 1, at);
    parts.push(slide);
    at += slide.length;
  });
  if (!directory) return concat(parts);
  const entries = [...offsets.entries()].sort((a, b) => a[0] - b[0]);
  const body = [];
  for (const [id, offset] of entries) body.push(u32(((1 << 20) | id) >>> 0, offset));
  const persistDirectory = atom(6002, concat(body));
  const directoryAt = at;
  parts.push(persistDirectory);
  const edit = atom(4085, u32(0, 0, 0, directoryAt, 0, 0, 0, 0));
  parts.push(edit);
  return concat(parts);
}

export const twoSlides = () =>
  build({
    list: [persist(1, 256), header(0), chars('First title'), header(1), chars('Point A\rPoint B\rPoint C'), persist(2, 257), header(6), chars('Second title'), header(5), chars('Subtitle')],
    slides: [slideContainer(textBox(4, 'Box on one')), slideContainer(textBox(4, 'Box on two'))]
  });

export const cstring = (instance, text) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return atom(4026, out, instance);
};

export const footers = (instance, flags, strings) => container(4057, [atom(4058, u32(((flags << 16) >>> 0))), ...strings.map((text, index) => (text === undefined ? new Uint8Array(0) : cstring(index, text)))], instance);

export const slideWith = (extra, ...boxes) => container(1006, [atom(1007, new Uint8Array(24)), ...extra, drawing(...boxes)]);
