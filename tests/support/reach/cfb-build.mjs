const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const NOSTREAM = 0xffffffff;
const MINI_CUTOFF = 4096;
const MINI = 64;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function patternBytes(length, seed) {
  const next = rng(seed);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.floor(next() * 256);
  return out;
}

function compareNames(a, b) {
  if (a.length !== b.length) return a.length - b.length;
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

export function buildCfb(items, options = {}) {
  const version = options.version || 3;
  const ss = version === 4 ? 4096 : 512;
  const per = ss / 4;
  const nodes = [{ name: 'Root Entry', type: 5, kids: [], path: '' }];
  const byPath = new Map([['', nodes[0]]]);
  const storageOf = (path) => {
    if (byPath.has(path)) return byPath.get(path);
    const cut = path.lastIndexOf('/');
    const parent = storageOf(cut === -1 ? '' : path.slice(0, cut));
    const node = { name: path.slice(cut + 1), type: 1, kids: [], path };
    nodes.push(node);
    parent.kids.push(node);
    byPath.set(path, node);
    return node;
  };
  for (const item of items) {
    if (item.storage) {
      storageOf(item.path);
      continue;
    }
    const cut = item.path.lastIndexOf('/');
    const parent = storageOf(cut === -1 ? '' : item.path.slice(0, cut));
    const node = { name: item.path.slice(cut + 1), type: 2, data: item.data, path: item.path, kids: [] };
    nodes.push(node);
    parent.kids.push(node);
    byPath.set(item.path, node);
  }
  nodes.forEach((n, i) => {
    n.sid = i;
    n.left = NOSTREAM;
    n.right = NOSTREAM;
    n.child = NOSTREAM;
  });
  const balance = (list) => {
    if (!list.length) return NOSTREAM;
    const mid = list.length >> 1;
    const node = list[mid];
    node.left = balance(list.slice(0, mid));
    node.right = balance(list.slice(mid + 1));
    return node.sid;
  };
  for (const n of nodes) if (n.type !== 2) n.child = balance([...n.kids].sort((a, b) => compareNames(a.name, b.name)));

  const streams = nodes.filter((n) => n.type === 2);
  const mini = streams.filter((n) => n.data.length > 0 && n.data.length < MINI_CUTOFF);
  const big = streams.filter((n) => n.data.length >= MINI_CUTOFF);
  let miniCount = 0;
  for (const n of mini) {
    n.miniStart = miniCount;
    miniCount += Math.ceil(n.data.length / MINI);
  }
  const miniBytes = miniCount * MINI;
  const groups = [];
  groups.push({ kind: 'dir', count: Math.ceil((nodes.length * 128) / ss) });
  if (miniCount) {
    groups.push({ kind: 'minifat', count: Math.ceil((miniCount * 4) / ss) });
    groups.push({ kind: 'ministream', count: Math.ceil(miniBytes / ss) });
  }
  for (const n of big) groups.push({ kind: 'stream', node: n, count: Math.ceil(n.data.length / ss) });
  if (options.directoryLast) {
    const rank = { stream: 0, ministream: 1, minifat: 2, dir: 3 };
    groups.sort((x, y) => rank[x.kind] - rank[y.kind]);
  }
  const content = groups.reduce((s, g) => s + g.count, 0);
  let fat = 1;
  let difat = 0;
  for (;;) {
    difat = fat > 109 ? Math.ceil((fat - 109) / (per - 1)) : 0;
    if (fat * per >= content + fat + difat) break;
    fat++;
  }
  const total = content + fat + difat;
  const order = [];
  for (const g of groups) for (let i = 0; i < g.count; i++) order.push({ g, i });
  if (options.scatter !== undefined) {
    const next = rng(options.scatter);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  const fatSids = [];
  const difatSids = [];
  let cursor = 0;
  if (options.fatAtEnd) {
    order.forEach((o) => {
      o.sid = cursor++;
    });
    for (let i = 0; i < fat; i++) fatSids.push(cursor++);
    for (let i = 0; i < difat; i++) difatSids.push(cursor++);
  } else {
    for (let i = 0; i < fat; i++) fatSids.push(cursor++);
    for (let i = 0; i < difat; i++) difatSids.push(cursor++);
    order.forEach((o) => {
      o.sid = cursor++;
    });
  }
  for (const g of groups) g.sids = [];
  for (const o of [...order].sort((a, b) => (a.g === b.g ? a.i - b.i : 0))) o.g.sids[o.i] = o.sid;

  const bytes = new Uint8Array(ss + total * ss);
  const view = new DataView(bytes.buffer);
  const put = (sid, offset, value) => view.setUint32(ss + sid * ss + offset, value, true);
  const fatTable = new Uint32Array(fat * per).fill(FREESECT);
  for (const s of fatSids) fatTable[s] = FATSECT;
  for (const s of difatSids) fatTable[s] = DIFSECT;
  for (const g of groups) g.sids.forEach((s, i) => {
    fatTable[s] = i + 1 < g.sids.length ? g.sids[i + 1] : ENDOFCHAIN;
  });
  fatSids.forEach((s, k) => {
    for (let i = 0; i < per; i++) put(s, i * 4, fatTable[k * per + i]);
  });
  const header = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  bytes.set(header, 0);
  view.setUint16(24, 0x3e, true);
  view.setUint16(26, version, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, version === 4 ? 12 : 9, true);
  view.setUint16(32, 6, true);
  const group = (kind) => groups.find((g) => g.kind === kind);
  view.setUint32(40, version === 4 ? group('dir').count : 0, true);
  view.setUint32(44, fat, true);
  view.setUint32(48, group('dir').sids[0], true);
  view.setUint32(56, MINI_CUTOFF, true);
  view.setUint32(60, miniCount ? group('minifat').sids[0] : ENDOFCHAIN, true);
  view.setUint32(64, miniCount ? group('minifat').count : 0, true);
  view.setUint32(68, difat ? difatSids[0] : ENDOFCHAIN, true);
  view.setUint32(72, difat, true);
  for (let i = 0; i < 109; i++) view.setUint32(76 + i * 4, i < fat ? fatSids[i] : FREESECT, true);
  let rest = fatSids.slice(109);
  difatSids.forEach((s, k) => {
    for (let i = 0; i < per - 1; i++) put(s, i * 4, i < rest.length ? rest[i] : FREESECT);
    rest = rest.slice(per - 1);
    put(s, (per - 1) * 4, k + 1 < difatSids.length ? difatSids[k + 1] : ENDOFCHAIN);
  });

  const writeChain = (sids, data) => {
    sids.forEach((s, i) => bytes.set(data.subarray(i * ss, (i + 1) * ss), ss + s * ss));
  };
  for (const g of groups) if (g.kind === 'stream') writeChain(g.sids, g.node.data);
  if (miniCount) {
    const container = new Uint8Array(group('ministream').count * ss);
    const miniFat = new Uint32Array(group('minifat').count * per).fill(FREESECT);
    for (const n of mini) {
      container.set(n.data, n.miniStart * MINI);
      const k = Math.ceil(n.data.length / MINI);
      for (let i = 0; i < k; i++) miniFat[n.miniStart + i] = i + 1 < k ? n.miniStart + i + 1 : ENDOFCHAIN;
    }
    writeChain(group('ministream').sids, container);
    writeChain(group('minifat').sids, new Uint8Array(miniFat.buffer));
  }
  const dir = new Uint8Array(group('dir').count * ss);
  const dv = new DataView(dir.buffer);
  nodes.forEach((n) => {
    const at = n.sid * 128;
    for (let i = 0; i < n.name.length; i++) dv.setUint16(at + i * 2, n.name.charCodeAt(i), true);
    dv.setUint16(at + 64, (n.name.length + 1) * 2, true);
    dir[at + 66] = n.type;
    dir[at + 67] = 1;
    dv.setUint32(at + 68, n.left, true);
    dv.setUint32(at + 72, n.right, true);
    dv.setUint32(at + 76, n.child, true);
    let start = ENDOFCHAIN;
    let size = 0;
    if (n.type === 5 && miniCount) {
      start = group('ministream').sids[0];
      size = miniBytes;
    } else if (n.type === 2 && n.data.length >= MINI_CUTOFF) {
      start = groups.find((g) => g.node === n).sids[0];
      size = n.data.length;
    } else if (n.type === 2 && n.data.length > 0) {
      start = n.miniStart;
      size = n.data.length;
    }
    if (n.type === 1) start = 0;
    dv.setUint32(at + 116, start, true);
    dv.setUint32(at + 120, size, true);
  });
  for (let i = nodes.length; i < dir.length / 128; i++) {
    dv.setUint32(i * 128 + 68, NOSTREAM, true);
    dv.setUint32(i * 128 + 72, NOSTREAM, true);
    dv.setUint32(i * 128 + 76, NOSTREAM, true);
  }
  writeChain(group('dir').sids, dir);

  const map = { sectorSize: ss, fatSids, difatSids, dir: group('dir').sids, entries: new Map() };
  if (miniCount) {
    map.miniFat = group('minifat').sids;
    map.miniStream = group('ministream').sids;
  }
  for (const n of nodes) map.entries.set(n.path, { sid: n.sid, sids: n.type === 2 && n.data.length >= MINI_CUTOFF ? groups.find((g) => g.node === n).sids : [], mini: n.type === 2 && n.data.length > 0 && n.data.length < MINI_CUTOFF });
  return { bytes, map };
}

export function sectorOffset(map, sid) {
  return (sid + 1) * map.sectorSize;
}

export function entryOffset(map, entrySid) {
  const per = map.sectorSize / 128;
  return sectorOffset(map, map.dir[Math.floor(entrySid / per)]) + (entrySid % per) * 128;
}

export function fatEntryOffset(map, sid) {
  const per = map.sectorSize / 4;
  return sectorOffset(map, map.fatSids[Math.floor(sid / per)]) + (sid % per) * 4;
}
