import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] || m));
}

export function words(text) {
  return text.split(/\s+/).filter(Boolean);
}

export function docxTokens(bytes) {
  const xml = strFromU8(unzipSync(bytes)['word/document.xml']);
  const text = xml
    .replace(/<w:(?:tab|br|cr)\b[^>]*\/>/g, ' ')
    .replace(/<\/w:p>/g, ' ')
    .replace(/<[^>]+>/g, '');
  return words(decode(text));
}

export function numberToken(token) {
  return /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(token) ? String(Number(Number(token).toPrecision(15))) : token;
}

function runs(xml, tag) {
  const out = [];
  const re = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[A-Za-z0-9]+:)?${tag}>`, 'g');
  let m;
  while ((m = re.exec(xml))) out.push(decode(m[1]));
  return out;
}

export function xlsxTokens(bytes) {
  const parts = unzipSync(bytes);
  const shared = [];
  if (parts['xl/sharedStrings.xml']) {
    const re = /<(?:[A-Za-z0-9]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g;
    const xml = strFromU8(parts['xl/sharedStrings.xml']);
    let m;
    while ((m = re.exec(xml))) shared.push(runs(m[1], 't').join(''));
  }
  const out = [];
  for (const name of Object.keys(parts).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()) {
    const xml = strFromU8(parts[name]);
    const re = /<(?:[A-Za-z0-9]+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g;
    let m;
    while ((m = re.exec(xml))) {
      const head = m[1] || '';
      const body = m[2] || '';
      const type = /\st\s*=\s*"([^"]*)"/.exec(head);
      const kind = type ? type[1] : null;
      if (kind === 'inlineStr') {
        words(runs(body, 't').join('')).forEach((w) => out.push(numberToken(w)));
        continue;
      }
      const v = runs(body, 'v')[0];
      if (v === undefined || v === '') continue;
      const text = kind === 's' ? shared[Number(v)] : v;
      if (text) words(text).forEach((w) => out.push(numberToken(w)));
    }
  }
  return out;
}

export function biffInfo(bytes) {
  let at = 0;
  let formulas = 0;
  let date1904 = false;
  while (at + 4 <= bytes.length) {
    const type = bytes[at] | (bytes[at + 1] << 8);
    const length = bytes[at + 2] | (bytes[at + 3] << 8);
    if (type === 0x0006 || type === 0x0206 || type === 0x0406) formulas++;
    if (type === 0x0022 && length >= 2) date1904 = (bytes[at + 4] | (bytes[at + 5] << 8)) === 1;
    at += 4 + length;
  }
  return { formulas, date1904 };
}

export function pptxTokens(bytes) {
  const parts = unzipSync(bytes);
  const out = [];
  const names = Object.keys(parts).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  for (const name of names) for (const text of runs(strFromU8(parts[name]), 't')) words(text).forEach((w) => out.push(w));
  return out;
}
