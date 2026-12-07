const UNSAFE = /(^\/|\\|(^|\/)\.\.?(\/|$)|\/\/)/;

function u16(b, at) {
  return b[at] | (b[at + 1] << 8);
}

function u32(b, at) {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
}

function sig(b, at, c, d) {
  return at >= 0 && at + 4 <= b.length && b[at] === 0x50 && b[at + 1] === 0x4b && b[at + 2] === c && b[at + 3] === d;
}

function latin(b, from, to) {
  let out = '';
  for (let i = from; i < to; i++) out += String.fromCharCode(b[i]);
  return out;
}

function hasZip64(b, from, length) {
  for (let at = from; at + 4 <= from + length; at += 4 + u16(b, at + 2)) if (u16(b, at) === 1) return true;
  return false;
}

function agrees(local, central, wide) {
  return local === 0 || local === central || (wide && local === 0xffffffff);
}

function findEocd(b) {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (sig(b, i, 5, 6)) return i;
  return -1;
}

export function auditZip(bytes, base = 0) {
  const issues = new Set();
  const eocd = findEocd(bytes);
  if (eocd === -1) return [];
  const total = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  let at = u32(bytes, eocd + 16) + base;
  if (!sig(bytes, at, 1, 2) || u16(bytes, eocd + 10) === 0xffff) return [];
  const cdStart = at;
  const names = new Set();
  const folded = new Set();
  const spans = [];
  for (let k = 0; k < total; k++) {
    if (!sig(bytes, at, 1, 2)) return [];
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const crc = u32(bytes, at + 16);
    const csize = u32(bytes, at + 20);
    const usize = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const local = u32(bytes, at + 42) + base;
    const name = latin(bytes, at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (csize === 0xffffffff || usize === 0xffffffff || local - base === 0xffffffff) return [];
    if (names.has(name)) issues.add('duplicate');
    else if (folded.has(name.toLowerCase())) issues.add('duplicate');
    names.add(name);
    folded.add(name.toLowerCase());
    if (UNSAFE.test(name)) issues.add('name');
    if (!sig(bytes, local, 3, 4)) continue;
    const lflags = u16(bytes, local + 6);
    const lmethod = u16(bytes, local + 8);
    const lnameLength = u16(bytes, local + 26);
    const lextra = u16(bytes, local + 28);
    if (lnameLength !== nameLength || latin(bytes, local + 30, local + 30 + lnameLength) !== name || lmethod !== method || ((lflags ^ flags) & ~0x806) !== 0) issues.add('header');
    else if (!(lflags & 8) && (u32(bytes, local + 14) !== crc || u32(bytes, local + 18) !== csize || u32(bytes, local + 22) !== usize)) issues.add('header');
    else if ((lflags & 8) && (!agrees(u32(bytes, local + 14), crc, false) || !agrees(u32(bytes, local + 18), csize, true) || !agrees(u32(bytes, local + 22), usize, true))) issues.add('header');
    else if ((lflags & 8) && u16(bytes, local + 4) >= 45 && !hasZip64(bytes, local + 30 + lnameLength, lextra)) issues.add('header');
    let end = local + 30 + lnameLength + lextra + csize;
    if (flags & 8) {
      const at16 = sig(bytes, end, 7, 8) ? end + 4 : end;
      if (at16 + 12 > bytes.length || u32(bytes, at16) !== crc || u32(bytes, at16 + 4) !== csize || u32(bytes, at16 + 8) !== usize) issues.add('descriptor');
      end = at16 + 12;
    } else if (sig(bytes, end, 7, 8) && end + 16 <= bytes.length && u32(bytes, end + 4) === crc && u32(bytes, end + 8) === csize) {
      issues.add('descriptor');
      end += 16;
    }
    spans.push([local, end]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) issues.add('overlap');
  if (spans.length && spans[0][0] > base && spans[0][0] - base >= 30 && sig(bytes, base, 3, 4)) issues.add('archives');
  if (cdStart + cdSize > eocd) issues.add('overlap');
  else if (cdStart + cdSize < eocd && !sig(bytes, eocd - 20, 6, 7)) issues.add('archives');
  return Array.from(issues);
}
