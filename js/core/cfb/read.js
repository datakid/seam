const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAXREGSECT = 0xfffffffa;
const ENDOFCHAIN = 0xfffffffe;
const STRAY_LIMIT = 8;
const FREESECT = 0xffffffff;
const UNKNOWN = 0xfffffffb;
const NOSTREAM = 0xffffffff;
const HEADER_DIFAT = 109;
const ENTRY_SIZE = 128;
const MINI_CUTOFF = 4096;
const MINI_SIZE = 64;
const TYPES = { 1: 'storage', 2: 'stream', 5: 'root' };
const ROOT_NAME = 'Root Entry';
const STAMP_FAT = 1;
const STAMP_DIR = 2;
const STAMP_MINIFAT = 3;
const STAMP_MINI = 4;
const PREFIX_REACH = 65536;

export const CFB_CODES = [
  'CFB_SIGNATURE', 'CFB_HEADER_FIELD', 'CFB_TRUNCATED', 'CFB_DIFAT_BROKEN', 'CFB_FAT_MISSING',
  'CFB_CHAIN_LOOP', 'CFB_CHAIN_BAD', 'CFB_CHAIN_SHARED', 'CFB_STREAM_SHORT', 'CFB_STREAM_HOLES',
  'CFB_SIZE_TOO_LARGE', 'CFB_DIR_BAD', 'CFB_DIR_LOOP', 'CFB_DIR_ORPHAN', 'CFB_MINI_BROKEN', 'CFB_NO_ROOT', 'CFB_PREFIX_DATA', 'CFB_HEADER_REBUILT', 'CFB_CHAIN_GUESSED'
];

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

function hex(bytes, from, length) {
  let out = '';
  let zero = true;
  for (let i = 0; i < length; i++) {
    const b = bytes[from + i] ?? 0;
    if (b) zero = false;
    out += b.toString(16).padStart(2, '0');
  }
  return zero ? '' : out;
}

function mergeRanges(ranges) {
  const out = [];
  for (const [from, to] of ranges) {
    if (to <= from) continue;
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

const MISSING_ENTRY = Object.freeze({ typeCode: 0, type: null, name: '', nameOk: true, left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, clsid: '', start: ENDOFCHAIN, declared: 0, tooLarge: false, missing: true });

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.length = bytes.length;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.findings = [];
    this.keys = new Set();
    this.truncated = false;
    this.fatGap = false;
    this.miniGap = false;
    this.quiet = false;
    this.guess = false;
  }

  u16(at) {
    return at >= 0 && at + 2 <= this.length ? this.view.getUint16(at, true) : 0;
  }

  u32(at) {
    return at >= 0 && at + 4 <= this.length ? this.view.getUint32(at, true) : 0;
  }

  find(code, path = '', detail = '') {
    if (this.quiet) return;
    const key = `${code}\u0000${path}\u0000${detail}`;
    if (this.keys.has(key)) return;
    this.keys.add(key);
    this.findings.push({ code, path, detail });
  }

  header() {
    let signature = this.length >= 8;
    for (let i = 0; signature && i < 8; i++) if (this.bytes[i] !== SIGNATURE[i]) signature = false;
    if (!signature) this.find('CFB_SIGNATURE');
    if (this.length < 76) {
      this.find('CFB_TRUNCATED', '', 'header');
      return null;
    }
    const byteOrder = this.u16(28);
    let major = this.u16(26);
    let shift = this.u16(30);
    if (!signature && byteOrder !== 0xfffe) return null;
    if (byteOrder !== 0xfffe) this.find('CFB_HEADER_FIELD', '', 'byteOrder');
    if (major !== 3 && major !== 4) {
      this.find('CFB_HEADER_FIELD', '', 'majorVersion');
      major = shift === 12 ? 4 : 3;
    }
    if (shift !== 9 && shift !== 12) {
      this.find('CFB_HEADER_FIELD', '', 'sectorShift');
      shift = major === 4 ? 12 : 9;
    } else if ((shift === 12) !== (major === 4)) {
      this.find('CFB_HEADER_FIELD', '', 'sectorShift');
    }
    if (this.u16(32) !== 6) this.find('CFB_HEADER_FIELD', '', 'miniSectorShift');
    if (this.u32(56) !== MINI_CUTOFF) this.find('CFB_HEADER_FIELD', '', 'miniStreamCutoff');
    const header = {
      major,
      sectorSize: 1 << shift,
      fatSectors: this.u32(44),
      firstDir: this.u32(48),
      firstMiniFat: this.u32(60),
      miniFatSectors: this.u32(64),
      firstDifat: this.u32(68),
      difatSectors: this.u32(72),
      difat: []
    };
    for (let i = 0; i < HEADER_DIFAT; i++) header.difat.push(76 + i * 4 + 4 <= this.length ? this.u32(76 + i * 4) : FREESECT);
    if (this.length < 512) this.find('CFB_TRUNCATED', '', 'header');
    return header;
  }

  looksFat(sid, limit = this.fileSectors + 1) {
    const at = this.offset(sid);
    const count = this.perSector;
    const marks = [];
    const distinct = new Set();
    let runs = 0;
    let top = 0;
    let plain = 0;
    let used = 0;
    let stray = 0;
    let previous = -2;
    for (let i = 0; i < count; i++) {
      const v = this.u32(at + i * 4);
      if (v === FREESECT) {
        previous = -2;
        continue;
      }
      used++;
      if (v === 0xfffffffd) marks.push(i);
      if (v === ENDOFCHAIN || v === 0xfffffffd || v === 0xfffffffc || v === 0xfffffffb || v === 0xfffffffa) {
        if (stray > 0) return null;
        previous = -2;
        continue;
      }
      if (v > limit) {
        if (++stray > STRAY_LIMIT) return null;
        previous = -2;
        continue;
      }
      if (stray > 0) return null;
      if (v === previous + 1) runs++;
      if (v > top) top = v;
      distinct.add(v);
      plain++;
      previous = v;
    }
    if (runs >= 4 || marks.length > 0) return { marks, runs, top, used: used - stray, weak: false };
    return stray === 0 && plain >= 8 && distinct.size >= plain * 0.95 && !(distinct.has(0) && plain > distinct.size) ? { marks, runs, top, used, weak: true } : null;
  }

  endsTheFile(sid, rank) {
    const first = rank * this.perSector;
    const count = this.fileSectors - first;
    if (rank < 1 || count < 1 || count >= 8) return false;
    const at = this.offset(sid);
    for (let i = 0; i < this.perSector; i++) {
      const v = this.u32(at + i * 4);
      if (i >= count) {
        if (v !== FREESECT) return false;
      } else if (v === FREESECT || v === 0xfffffffc || v === 0xfffffffd) {
        return false;
      } else if (v !== ENDOFCHAIN && (v < first || v >= this.fileSectors)) {
        return false;
      }
    }
    return true;
  }

  rankByRuns(sid) {
    const at = this.offset(sid);
    const votes = new Map();
    let counted = 0;
    for (let i = 0; i < this.perSector; i++) {
      const v = this.u32(at + i * 4);
      if (v > MAXREGSECT) continue;
      counted++;
      const d = v - i - 1;
      if (d >= 0 && d % this.perSector === 0) votes.set(d / this.perSector, (votes.get(d / this.perSector) || 0) + 1);
    }
    let best = -1;
    let most = 0;
    for (const [rank, n] of votes) if (n > most) {
      best = rank;
      most = n;
    }
    return most >= Math.max(3, counted / 4) ? best : -1;
  }

  rankByMarks(marks, own) {
    let found = -1;
    const top = Math.ceil(this.fileSectors / this.perSector);
    for (let r = 0; r <= top; r++) {
      if (!marks.every((j) => own.has(r * this.perSector + j))) continue;
      if (found !== -1) return -1;
      found = r;
    }
    return found;
  }

  rootCandidates() {
    const out = [];
    const limit = Math.min(this.fileSectors, this.sectorLimit);
    for (let sid = 0; sid < limit; sid++) {
      if (this.available(sid, 0, ENTRY_SIZE) < ENTRY_SIZE) continue;
      if (this.rootLike(this.offset(sid))) out.push(sid);
    }
    return out;
  }

  rootLike(at) {
    if (this.bytes[at + 66] !== 5 || this.bytes[at + 67] > 1) return false;
    const length = this.u16(at + 64);
    if (length < 2 || length > 64 || length % 2 !== 0 || this.u16(at) === 0) return false;
    let odd = 0;
    for (let i = 68; i < 80; i += 4) {
      const id = this.u32(at + i);
      if (id !== FREESECT && id > 0xffff) odd++;
    }
    return odd <= 1;
  }

  isRootName(at) {
    const want = 'Root Entry';
    if (this.u16(at + 64) !== want.length * 2 + 2) return false;
    for (let i = 0; i < want.length; i++) if (this.u16(at + i * 2) !== want.charCodeAt(i)) return false;
    return true;
  }

  latestRoot(roots) {
    const named = roots.filter((sid) => this.isRootName(this.offset(sid)));
    const pool = named.length ? named : roots;
    if (pool.length < 2) return null;
    let latest = null;
    let top = 0;
    let tied = false;
    for (const sid of pool) {
      const at = this.offset(sid);
      const high = this.u32(at + 112);
      const time = high >= 0x1b00000 && high <= 0x2300000 ? high * 4294967296 + this.u32(at + 108) : 0;
      if (time === top) tied = true;
      else if (time > top) {
        top = time;
        latest = sid;
        tied = false;
      }
    }
    return tied ? null : latest;
  }

  smallStreams(first, entryOf) {
    const out = [];
    const seen = new Set();
    for (let sid = first; sid !== null && sid < this.fileSectors && !seen.has(sid); sid = entryOf(sid)) {
      seen.add(sid);
      if (this.available(sid, 0, this.ss) < this.ss) break;
      for (let at = this.offset(sid), end = at + this.ss; at < end; at += ENTRY_SIZE) {
        const size = this.u32(at + 120);
        if (this.bytes[at + 66] === 2 && size > 0 && size < MINI_CUTOFF) out.push({ start: this.u32(at + 116), length: Math.ceil(size / MINI_SIZE) });
      }
    }
    return out;
  }

  fitsMini(sid, streams, count) {
    if (this.available(sid, 0, this.ss) < this.ss) return false;
    const at = this.offset(sid);
    for (let i = count; i < this.perSector; i++) if (this.u32(at + i * 4) !== FREESECT) return false;
    const taken = new Set();
    for (const { start, length } of streams) {
      for (let m = start, n = 0; n < length && m < this.perSector; n++) {
        if (m >= count || taken.has(m)) return false;
        taken.add(m);
        m = this.u32(at + m * 4);
        if (n === length - 1 ? m !== ENDOFCHAIN : m > MAXREGSECT) return false;
      }
    }
    return true;
  }

  assemble(ss) {
    this.setup({ sectorSize: ss });
    const roots = this.rootCandidates();
    if (!roots.length) return null;
    const anchors = roots.filter((sid) => this.isRootName(this.offset(sid)));
    let largest = -Infinity;
    for (const sid of anchors.length ? anchors : roots) largest = Math.max(largest, this.u32(this.offset(sid) + 120));
    const miniCount = Math.ceil(largest / MINI_SIZE);
    const per = this.perSector;
    const claims = new Map();
    const loose = [];
    const spare = [];
    const lastRank = Math.ceil(this.fileSectors / per) - 1;
    for (let sid = 0; sid < this.fileSectors; sid++) {
      if (this.available(sid, 0, this.ss) < this.ss) continue;
      const hit = this.looksFat(sid);
      if (!hit) {
        const mini = miniCount > this.fileSectors ? this.looksFat(sid, miniCount + 1) : null;
        if (mini && !mini.marks.length && mini.runs >= 4) spare.push({ sid, marks: [], used: mini.used });
        else if (this.endsTheFile(sid, lastRank)) {
          if (!claims.has(lastRank)) claims.set(lastRank, []);
          claims.get(lastRank).push({ sid, marks: [], weak: true, used: this.fileSectors - lastRank * per, rank: lastRank, tier: 0 });
        }
        continue;
      }
      const c = { sid, marks: hit.marks, weak: hit.weak, used: hit.used, rank: -1, tier: 0 };
      if (hit.marks.includes(sid % per)) {
        const own = Math.floor(sid / per);
        const byRuns = hit.weak ? -1 : this.rankByRuns(sid);
        c.rank = byRuns >= 0 && byRuns !== own ? byRuns : own;
        c.tier = c.rank === own ? 3 : 2;
      } else if (!hit.weak) {
        c.rank = this.rankByRuns(sid);
        c.tier = hit.marks.length ? 2 : 1;
      }
      if (c.rank < 0) {
        if (!hit.marks.length && hit.top < miniCount && !(this.fileSectors <= per && hit.used >= this.fileSectors * 0.9)) spare.push(c);
        else loose.push(c);
      } else if (!hit.marks.length && Math.abs(hit.used - Math.max(0, Math.min(per, miniCount - c.rank * per))) < Math.abs(hit.used - Math.max(0, Math.min(per, this.fileSectors - c.rank * per)))) {
        spare.push(c);
      } else {
        if (!claims.has(c.rank)) claims.set(c.rank, []);
        claims.get(c.rank).push(c);
      }
    }
    const chosen = new Map();
    const looking = [...claims.values()].flat().concat(loose).filter((c) => c.marks.length).map((c) => c.sid);
    const clashes = (c) => {
      let n = 0;
      for (const sid of looking) {
        if (Math.floor(sid / per) !== c.rank) continue;
        const v = this.u32(this.offset(c.sid) + (sid % per) * 4);
        if (v !== FREESECT && v !== 0xfffffffd) n++;
      }
      return n;
    };
    const marked = (c) => c.marks.map((j) => c.rank * per + j);
    const latest = this.latestRoot(roots);
    const holds = (c) => {
      if (latest === null || c.rank !== Math.floor(latest / per)) return 0;
      const at = latest % per;
      if (this.u32(this.offset(c.sid) + at * 4) === FREESECT) return -1;
      return at > 0 && this.u32(this.offset(c.sid) + (at - 1) * 4) === latest ? -1 : 1;
    };
    const ranks = [...claims.keys()];
    const picks = new Map();
    for (const rank of ranks) {
      claims.get(rank).sort((x, y) => holds(y) - holds(x) || y.tier - x.tier || clashes(x) - clashes(y) || y.used - x.used || x.sid - y.sid);
      picks.set(rank, claims.get(rank)[0]);
    }
    const competing = new Set([...claims.values()].flat().map((c) => c.sid));
    const step = (sid) => {
      const c = picks.get(Math.floor(sid / per));
      return c ? this.u32(this.offset(c.sid) + (sid % per) * 4) : null;
    };
    const directories = latest !== null ? [latest] : anchors.length ? anchors : roots;
    const fits = () => {
      let best = -Infinity;
      for (const root of directories) {
        let score = 0;
        const seen = new Set();
        for (let sid = root; sid !== null && sid < this.fileSectors && !seen.has(sid); sid = step(sid)) {
          seen.add(sid);
          for (let at = this.offset(sid), end = at + this.ss; at < end; at += ENTRY_SIZE) {
            const size = this.u32(at + 120);
            if (this.bytes[at + 66] !== 2 || size < MINI_CUTOFF || size > this.fileSectors * this.ss) continue;
            const want = Math.ceil(size / this.ss);
            let n = 0;
            let v = this.u32(at + 116);
            const walked = new Set();
            while (v !== null && v < this.fileSectors && !walked.has(v) && n <= want) {
              walked.add(v);
              n++;
              v = step(v);
            }
            score += v === ENDOFCHAIN && n === want ? 1 : -1;
          }
        }
        best = Math.max(best, score);
      }
      return best;
    };
    const measure = () => {
      const set = new Set([...picks.values()].map((c) => c.sid));
      let agree = 0;
      let clash = 0;
      let used = 0;
      let current = 0;
      for (const c of picks.values()) {
        current += holds(c);
        for (const sid of marked(c)) agree += set.has(sid) ? 1 : competing.has(sid) ? -3 : 0;
        clash += clashes(c);
        used += c.used;
      }
      return [current, fits(), agree, -clash, used];
    };
    const better = (a, b) => {
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
      return false;
    };
    for (let round = 0; round < 2; round++) {
      for (const rank of ranks) {
        const list = claims.get(rank);
        if (list.length < 2) continue;
        let top = picks.get(rank);
        let score = measure();
        for (const c of list.slice(0, 4)) {
          picks.set(rank, c);
          const next = measure();
          if (better(next, score)) {
            top = c;
            score = next;
          }
        }
        picks.set(rank, top);
      }
    }
    for (const [rank, list] of claims) {
      chosen.set(rank, picks.get(rank));
      for (const c of list) {
        if (c === picks.get(rank)) continue;
        if (c.tier >= 2 || c.used >= per / 2) loose.push(c);
        else spare.push(c);
      }
    }
    const slots = Math.ceil(this.fileSectors / per);
    const free = slots - chosen.size;
    const fillable = loose.filter((c) => !c.weak || loose.length <= free);
    let next = 0;
    for (const c of loose.sort((x, y) => x.sid - y.sid)) {
      if (!fillable.includes(c)) {
        spare.push(c);
        continue;
      }
      while (chosen.has(next)) next++;
      if (next < slots) chosen.set(next, c);
      else spare.push(c);
    }
    let score = 0;
    for (const [, c] of chosen) {
      const cover = chosen.get(Math.floor(c.sid / per));
      if (cover && this.u32(this.offset(cover.sid) + (c.sid % per) * 4) === 0xfffffffd) score++;
    }
    return { ss, roots, latest, chosen, spare, score, miniCount };
  }

  rebuild() {
    if (this.length < 1024) return null;
    let pick = this.assemble(512);
    if (this.length % 4096 === 0) {
      const other = this.assemble(4096);
      if (other && (!pick || other.score > pick.score)) pick = other;
    }
    if (!pick) return null;
    this.setup({ sectorSize: pick.ss });
    const { chosen } = pick;
    let top = -1;
    for (const key of chosen.keys()) if (key > top) top = key;
    const entryOf = (sid) => {
      const c = chosen.get(Math.floor(sid / this.perSector));
      return c ? this.u32(this.offset(c.sid) + (sid % this.perSector) * 4) : null;
    };
    const used = pick.roots.filter((sid) => {
      const v = entryOf(sid);
      return v !== null && v !== FREESECT;
    });
    const named = (sid) => this.isRootName(this.offset(sid));
    const heads = used.includes(pick.latest) && ![...chosen.keys()].some((r) => Array.from({ length: this.perSector }, (_, i) => entryOf(r * this.perSector + i)).includes(pick.latest));
    const root = heads ? pick.latest : used.find(named) ?? pick.roots.find(named) ?? (used.length ? used[0] : pick.roots[pick.roots.length - 1]);
    const difat = [];
    for (let r = 0; r <= top; r++) difat.push(chosen.has(r) ? chosen.get(r).sid : FREESECT);
    while (difat.length < HEADER_DIFAT) difat.push(FREESECT);
    const spare = pick.spare.sort((a, b) => a.sid - b.sid);
    const successors = new Set(spare.map((c) => entryOf(c.sid)).filter((v) => v !== null && v <= MAXREGSECT));
    const spareSids = new Set(spare.map((c) => c.sid));
    const want = Math.ceil(pick.miniCount / this.perSector);
    const closed = (sid) => {
      const seen = new Set();
      for (let at = sid; spareSids.has(at) && !seen.has(at); ) {
        seen.add(at);
        const v = entryOf(at);
        if (v === ENDOFCHAIN) return seen.size;
        if (v === null || v > MAXREGSECT) return 0;
        at = v;
      }
      return 0;
    };
    const whole = spare.filter((c) => !successors.has(c.sid) && closed(c.sid) === want);
    const live = spare.filter((c) => entryOf(c.sid) !== FREESECT);
    const pool = whole.length ? whole : live.length ? live : spare;
    let mini = (pool.find((c) => !successors.has(c.sid)) || pool[0])?.sid;
    const small = this.smallStreams(root, entryOf);
    const count = Math.ceil(this.u32(this.offset(root) + 120) / MINI_SIZE);
    if (small.length && !(mini !== undefined && this.fitsMini(mini, small, count))) {
      const fits = [];
      for (let sid = 0; sid < this.fileSectors; sid++) if (this.fitsMini(sid, small, count)) fits.push(sid);
      mini = fits.find((sid) => entryOf(sid) !== FREESECT) ?? fits[0] ?? mini;
    }
    this.guess = true;
    this.find('CFB_HEADER_REBUILT', '', `${pick.ss} ${chosen.size}`);
    return {
      major: pick.ss === 4096 ? 4 : 3,
      sectorSize: pick.ss,
      fatSectors: top + 1,
      firstDir: root,
      firstMiniFat: mini ?? ENDOFCHAIN,
      miniFatSectors: 0,
      firstDifat: ENDOFCHAIN,
      difatSectors: 0,
      difat
    };
  }

  setup(header) {
    this.ss = header.sectorSize;
    this.perSector = this.ss / 4;
    this.fileSectors = Math.max(0, Math.ceil((this.length - this.ss) / this.ss));
    this.sectorLimit = Math.max(this.fileSectors * 4, 4096);
  }

  offset(sid) {
    return (sid + 1) * this.ss;
  }

  available(sid, from, want) {
    return Math.max(0, Math.min(want, this.length - this.offset(sid) - from));
  }

  validSid(sid) {
    return sid <= MAXREGSECT && sid < this.sectorLimit;
  }

  readFat(header) {
    const isFree = (v) => v === FREESECT || v === ENDOFCHAIN;
    const all = header.difat.slice();
    const difatSids = new Set();
    let sid = header.firstDifat;
    let remaining = header.difatSectors;
    const walkDifat = remaining > 0 || (!all.some(isFree) && !isFree(sid) && header.fatSectors > HEADER_DIFAT);
    if (walkDifat && remaining === 0) this.find('CFB_HEADER_FIELD', '', 'difatSectors');
    while (walkDifat && !isFree(sid)) {
      if (!this.validSid(sid)) {
        this.find('CFB_DIFAT_BROKEN', '', 'bad sector id');
        break;
      }
      if (difatSids.has(sid)) {
        this.find('CFB_DIFAT_BROKEN', '', 'loop');
        break;
      }
      difatSids.add(sid);
      if (this.available(sid, 0, this.ss) < this.ss) {
        this.find('CFB_DIFAT_BROKEN', '', 'sector past the end');
        this.truncated = true;
        break;
      }
      const at = this.offset(sid);
      for (let i = 0; i < this.perSector - 1; i++) all.push(this.u32(at + i * 4));
      remaining--;
      sid = this.u32(at + (this.perSector - 1) * 4);
      if (all.length * this.perSector >= this.sectorLimit) break;
    }
    if (remaining > 0 && header.difatSectors > 0 && isFree(sid)) this.find('CFB_DIFAT_BROKEN', '', 'fewer sectors than declared');
    let lead = 0;
    while (lead < all.length && !isFree(all[lead])) lead++;
    let last = all.length;
    while (last > 0 && isFree(all[last - 1])) last--;
    const count = Math.min(Math.max(header.fatSectors, lead), last);
    if (header.fatSectors !== count) this.find('CFB_HEADER_FIELD', '', 'fatSectors');
    const slots = all.slice(0, count);
    if (count > lead) this.find('CFB_DIFAT_BROKEN', '', 'gap in the list');
    const limit = this.guess ? this.sectorLimit : Math.min(this.sectorLimit, slots.length * this.perSector);
    const fat = new Uint32Array(limit).fill(UNKNOWN);
    for (let k = 0; k < slots.length; k++) {
      const base = k * this.perSector;
      if (base >= limit) break;
      const fs = slots[k];
      if (isFree(fs)) continue;
      if (!this.validSid(fs)) {
        this.find('CFB_DIFAT_BROKEN', '', 'bad sector id');
        continue;
      }
      const have = this.available(fs, 0, this.ss);
      if (have < this.ss) this.fatGap = true;
      const at = this.offset(fs);
      const count = Math.min(Math.floor(have / 4), limit - base);
      for (let i = 0; i < count; i++) fat[base + i] = this.view.getUint32(at + i * 4, true);
    }
    this.fat = fat;
    this.sectorLimit = limit;
    this.owner = new Int32Array(limit);
    this.seen = new Int32Array(limit);
    for (const fs of slots) if (fs < limit) this.owner[fs] = STAMP_FAT;
    for (const ds of difatSids) if (ds < limit) this.owner[ds] = STAMP_FAT;
  }

  walk(start, stamp, need, table, owner, seen, limit, accept = null) {
    const sids = [];
    let sid = start;
    let end = 'end';
    let shared = false;
    let guessed = false;
    while (sids.length < need) {
      if (sid === ENDOFCHAIN) {
        end = 'short';
        break;
      }
      if (sid === UNKNOWN) {
        end = 'unknown';
        break;
      }
      if (sid > MAXREGSECT || sid >= limit) {
        end = 'bad';
        break;
      }
      if (seen[sid] === stamp) {
        end = 'loop';
        break;
      }
      seen[sid] = stamp;
      if (owner[sid] && owner[sid] !== stamp) shared = true;
      else owner[sid] = stamp;
      sids.push(sid);
      if (sids.length >= need) break;
      sid = table[sid];
      if (sid === UNKNOWN && this.guess && accept && accept(sids[sids.length - 1] + 1, owner, stamp)) {
        sid = sids[sids.length - 1] + 1;
        guessed = true;
      }
    }
    return { sids, end, shared, guessed };
  }

  chainEnd(result, path, what) {
    if (result.end === 'loop') this.find('CFB_CHAIN_LOOP', path, what);
    else if (result.end === 'bad') this.find('CFB_CHAIN_BAD', path, what);
    else if (result.end === 'unknown' && what === 'mini') {
      this.find('CFB_MINI_BROKEN', '', 'mini FAT');
      if (this.miniGap) this.truncated = true;
    } else if (result.end === 'unknown') {
      this.find('CFB_FAT_MISSING', path, what);
      if (this.fatGap) this.truncated = true;
    }
    if (result.shared) this.find('CFB_CHAIN_SHARED', path, what);
    if (result.guessed) this.find('CFB_CHAIN_GUESSED', path, what);
  }

  acceptData(sid, owner, stamp) {
    return sid < this.fileSectors && (!owner[sid] || owner[sid] === stamp);
  }

  acceptDirectory(sid) {
    if (sid >= this.fileSectors || this.available(sid, 0, this.ss) < this.ss) return false;
    const at = this.offset(sid);
    for (let i = 0; i < this.ss / ENTRY_SIZE; i++) {
      const e = at + i * ENTRY_SIZE;
      const type = this.bytes[e + 66];
      const length = this.u16(e + 64);
      if (type === 0) {
        if (length !== 0) return false;
        continue;
      }
      if (!TYPES[type] || length < 2 || length > 64 || length % 2 !== 0 || this.u16(e + length - 2) !== 0) return false;
    }
    return true;
  }

  layout(sids, declared, unit, place) {
    const holes = [];
    let size = 0;
    let present = 0;
    let missing = 0;
    let anyMissing = false;
    for (let k = 0; k < sids.length; k++) {
      const from = k * unit;
      if (from >= declared) break;
      const want = Math.min(unit, declared - from);
      const have = place(sids[k], want);
      if (have < want) {
        holes.push([from + have, from + want]);
        missing += want - have;
        anyMissing = true;
      }
      if (have > 0) {
        present += have;
        if (missing <= present) size = from + have;
      }
    }
    const kept = mergeRanges(holes.filter(([from]) => from < size).map(([from, to]) => [from, Math.min(to, size)]));
    return { size, holes: kept, anyMissing };
  }

  fatPlace(sid, want) {
    const have = this.available(sid, 0, want);
    if (have < want) this.truncated = true;
    return have;
  }

  readChainBytes(sids, size) {
    const out = new Uint8Array(size);
    for (let k = 0; k < sids.length; k++) {
      const from = k * this.ss;
      if (from >= size) break;
      const want = Math.min(this.ss, size - from);
      const have = this.available(sids[k], 0, want);
      if (have > 0) {
        const at = this.offset(sids[k]);
        out.set(this.bytes.subarray(at, at + have), from);
      }
    }
    return out;
  }

  directory(header) {
    let start = header.firstDir;
    const plausible = this.validSid(start) && this.available(start, 0, ENTRY_SIZE) === ENTRY_SIZE && this.bytes[this.offset(start) + 66] === 5;
    if (!plausible) {
      const found = this.scanForRoot();
      if (found !== -1) {
        this.find('CFB_HEADER_FIELD', '', 'firstDirectorySector');
        start = found;
      }
    }
    const chain = this.walk(start, STAMP_DIR, this.sectorLimit, this.fat, this.owner, this.seen, this.sectorLimit, (sid) => this.acceptDirectory(sid));
    this.chainEnd(chain, '', 'directory');
    const perSector = this.ss / ENTRY_SIZE;
    const raw = [];
    for (let k = 0; k < chain.sids.length; k++) {
      const sid = chain.sids[k];
      const have = this.available(sid, 0, this.ss);
      const at = this.offset(sid);
      for (let i = 0; i < perSector; i++) {
        const id = k * perSector + i;
        raw.push((i + 1) * ENTRY_SIZE <= have ? this.entry(at + i * ENTRY_SIZE, id) : { ...MISSING_ENTRY, sid: id });
      }
    }
    while (raw.length && raw[raw.length - 1].missing) raw.pop();
    return raw;
  }

  scanForRoot() {
    const limit = Math.min(this.fileSectors, this.sectorLimit);
    for (let sid = 0; sid < limit; sid++) {
      if (this.available(sid, 0, ENTRY_SIZE) < ENTRY_SIZE) continue;
      const at = this.offset(sid);
      if (this.bytes[at + 66] === 5 && this.name(at) === ROOT_NAME) return sid;
    }
    return -1;
  }

  name(at) {
    const length = this.u16(at + 64);
    const chars = length >= 2 && length <= 64 && length % 2 === 0 ? length / 2 - 1 : 32;
    let out = '';
    for (let i = 0; i < chars; i++) {
      const code = this.u16(at + i * 2);
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    return out;
  }

  entry(at, sid) {
    const typeCode = this.bytes[at + 66];
    const nameLength = this.u16(at + 64);
    const low = this.u32(at + 120);
    const high = this.u32(at + 124);
    let declared = low;
    let tooLarge = false;
    if (this.ss === 4096 && high) {
      const value = high * 4294967296 + low;
      if (value > Number.MAX_SAFE_INTEGER) tooLarge = true;
      declared = Math.min(value, Number.MAX_SAFE_INTEGER);
    }
    return {
      sid,
      typeCode,
      type: TYPES[typeCode] || null,
      name: this.name(at),
      nameOk: typeCode === 0 || (nameLength >= 2 && nameLength <= 64 && nameLength % 2 === 0 && this.u16(at + nameLength - 2) === 0),
      left: this.u32(at + 68),
      right: this.u32(at + 72),
      child: this.u32(at + 76),
      clsid: hex(this.bytes, at + 80, 16),
      start: this.u32(at + 116),
      declared,
      tooLarge,
      missing: false
    };
  }
}

function walkTree(reader, raw) {
  const count = raw.length;
  const visited = new Uint8Array(count);
  const ordered = [];
  let rootSid = 0;
  let root = count ? raw[0] : null;
  if (root && root.typeCode !== 5) {
    const index = raw.findIndex((e) => e.typeCode === 5);
    if (index !== -1) {
      reader.find('CFB_DIR_BAD', '', 'root entry is not first');
      rootSid = index;
      root = raw[index];
    } else if (!root.missing && root.child < count) {
      reader.find('CFB_DIR_BAD', '', 'root entry type');
      root = { ...root, typeCode: 5, type: 'root' };
    } else {
      root = null;
    }
  }
  if (!root) {
    reader.find('CFB_NO_ROOT', '', 'no root entry');
    return { root: null, ordered, orphans: [] };
  }
  visited[rootSid] = 1;
  ordered.push({ raw: root, path: '', top: true });
  const badId = (id) => id !== NOSTREAM && id >= count;
  const storages = [{ raw: root, path: '', top: true }];
  for (let s = 0; s < storages.length; s++) {
    const storage = storages[s];
    const names = new Set();
    const stack = [];
    const kids = [];
    let current = storage.raw.child;
    if (badId(current)) {
      reader.find('CFB_DIR_BAD', storage.path, 'child id');
      current = NOSTREAM;
    }
    while (stack.length || current !== NOSTREAM) {
      if (current !== NOSTREAM) {
        if (visited[current]) {
          reader.find('CFB_DIR_LOOP', storage.path, `entry ${current}`);
          current = NOSTREAM;
          continue;
        }
        visited[current] = 1;
        const e = raw[current];
        if (!e.type) {
          if (e.missing) reader.truncated = true;
          reader.find('CFB_DIR_BAD', storage.path, e.missing ? `entry ${current} missing` : `entry ${current} type`);
          current = NOSTREAM;
          continue;
        }
        stack.push(e);
        current = e.left;
        if (badId(current)) {
          reader.find('CFB_DIR_BAD', storage.path, `entry ${e.sid} left id`);
          current = NOSTREAM;
        }
        continue;
      }
      const e = stack.pop();
      if (e.type === 'root') {
        reader.find('CFB_DIR_BAD', storage.path, `entry ${e.sid} is a second root`);
      } else {
        const path = storage.top ? e.name : `${storage.path}/${e.name}`;
        const key = e.name.toUpperCase();
        if (!e.nameOk) reader.find('CFB_DIR_BAD', path, 'name length');
        if (names.has(key)) {
          reader.find('CFB_DIR_BAD', path, 'duplicate name');
        } else {
          names.add(key);
          kids.push({ raw: e, path });
        }
      }
      current = e.right;
      if (badId(current)) {
        reader.find('CFB_DIR_BAD', storage.path, `entry ${e.sid} right id`);
        current = NOSTREAM;
      }
    }
    for (const kid of kids) {
      ordered.push(kid);
      if (kid.raw.type === 'storage') storages.push(kid);
    }
  }
  const orphans = [];
  for (let sid = 0; sid < count; sid++) if (!visited[sid] && raw[sid].type === 'stream') orphans.push(raw[sid]);
  return { root, ordered, orphans };
}

function emptyResult(reader, header) {
  return {
    ok: false,
    version: header ? header.major : null,
    sectorSize: header ? header.sectorSize : null,
    findings: reader.findings,
    entries: [],
    streams: new Map(),
    orphans: [],
    find: () => null,
    read: () => null
  };
}

function signatureAt(bytes) {
  const last = Math.min(bytes.length - 8, PREFIX_REACH);
  for (let at = 0; at <= last; at++) {
    if (bytes[at] !== SIGNATURE[0]) continue;
    let hit = true;
    for (let i = 1; hit && i < 8; i++) if (bytes[at + i] !== SIGNATURE[i]) hit = false;
    if (hit) return at;
  }
  return -1;
}

export function readCfb(input) {
  const whole = asBytes(input);
  const start = signatureAt(whole);
  if (start > 0 && (whole.length % 512 !== 0 || (whole.length - start) % 512 === 0)) {
    const behind = readFrom(whole.subarray(start), start);
    if (behind.ok) return behind;
  }
  return readFrom(whole, 0);
}

function readFrom(bytes, start) {
  const reader = new Reader(bytes);
  if (start > 0) reader.find('CFB_PREFIX_DATA', '', String(start));
  const header = reader.header() || reader.rebuild();
  if (!header) {
    reader.find('CFB_NO_ROOT', '', 'no header');
    return emptyResult(reader, null);
  }
  reader.setup(header);
  reader.readFat(header);
  const tree = walkTree(reader, reader.directory(header));
  if (!tree.root) {
    if (reader.truncated) reader.find('CFB_TRUNCATED');
    return emptyResult(reader, header);
  }

  const root = tree.root;
  const ss = reader.ss;
  let stamp = STAMP_MINI + 1;
  const isMini = (e) => e.declared > 0 && e.declared < MINI_CUTOFF;
  const needsMini = tree.ordered.some((o) => o.raw.type === 'stream' && isMini(o.raw)) || tree.orphans.some(isMini);

  const container = { sids: [], size: 0, holes: [] };
  let miniFat = new Uint32Array(0);
  let miniLimit = 0;
  if (needsMini) {
    const rootDeclared = Math.min(root.declared, reader.sectorLimit * ss);
    if (root.declared > reader.length) reader.find('CFB_SIZE_TOO_LARGE', '', 'mini stream');
    const chain = reader.walk(root.start, STAMP_MINI, Math.ceil(rootDeclared / ss), reader.fat, reader.owner, reader.seen, reader.sectorLimit, (sid, owner, stamp) => reader.acceptData(sid, owner, stamp));
    reader.chainEnd(chain, '', 'mini stream');
    const laid = reader.layout(chain.sids, rootDeclared, ss, (sid, want) => reader.fatPlace(sid, want));
    container.sids = chain.sids;
    container.size = laid.size;
    container.holes = laid.holes;
    if (laid.size < root.declared || laid.holes.length) reader.find('CFB_MINI_BROKEN', '', 'mini stream');

    const want = header.miniFatSectors > 0 ? Math.min(header.miniFatSectors, reader.sectorLimit) : reader.guess ? Math.max(1, Math.ceil(Math.ceil(rootDeclared / MINI_SIZE) / reader.perSector)) : reader.sectorLimit;
    const fatChain = reader.walk(header.firstMiniFat, STAMP_MINIFAT, want, reader.fat, reader.owner, reader.seen, reader.sectorLimit, (sid, owner, stamp) => reader.acceptData(sid, owner, stamp));
    reader.chainEnd(fatChain, '', 'mini FAT');
    if (!fatChain.sids.length || fatChain.sids.length < header.miniFatSectors) reader.find('CFB_MINI_BROKEN', '', 'mini FAT');
    miniLimit = reader.guess && !fatChain.sids.length ? Math.ceil(rootDeclared / MINI_SIZE) : Math.min(fatChain.sids.length * reader.perSector, Math.ceil(rootDeclared / MINI_SIZE));
    miniFat = new Uint32Array(miniLimit).fill(UNKNOWN);
    for (let k = 0; k < fatChain.sids.length; k++) {
      const base = k * reader.perSector;
      if (base >= miniLimit) break;
      const have = reader.available(fatChain.sids[k], 0, ss);
      if (have < ss) reader.miniGap = true;
      const at = reader.offset(fatChain.sids[k]);
      const n = Math.min(Math.floor(have / 4), miniLimit - base);
      for (let i = 0; i < n; i++) miniFat[base + i] = reader.view.getUint32(at + i * 4, true);
    }
  }
  const miniOwner = new Int32Array(miniLimit);
  const miniSeen = new Int32Array(miniLimit);

  const miniPlace = (m, want) => {
    const from = m * MINI_SIZE;
    let have = Math.max(0, Math.min(want, container.size - from));
    for (const [a, b] of container.holes) {
      if (b <= from || a >= from + have) continue;
      have = Math.max(0, a - from);
    }
    return have;
  };

  const finish = (e, path, chain, laid, mini) => {
    const complete = laid.size === e.declared && laid.holes.length === 0;
    if (laid.size < e.declared) {
      const why = chain.end === 'unknown' ? 'fat missing' : chain.end === 'short' ? 'chain ends early' : laid.anyMissing ? 'file ends' : chain.end;
      reader.find('CFB_STREAM_SHORT', path, why);
    }
    if (laid.holes.length) reader.find('CFB_STREAM_HOLES', path);
    return { mini, sids: chain.sids, size: laid.size, holes: laid.holes, complete, shared: chain.shared };
  };

  const plan = (e, path) => {
    const declared = e.declared;
    const id = stamp++;
    if (declared === 0) return { mini: false, sids: [], size: 0, holes: [], complete: true, shared: false };
    if (declared < MINI_CUTOFF) {
      if (declared > root.declared) reader.find('CFB_SIZE_TOO_LARGE', path);
      const chain = reader.walk(e.start, id, Math.ceil(declared / MINI_SIZE), miniFat, miniOwner, miniSeen, miniLimit, (sid) => sid < miniLimit);
      reader.chainEnd(chain, path, 'mini');
      return finish(e, path, chain, reader.layout(chain.sids, declared, MINI_SIZE, miniPlace), true);
    }
    if (e.tooLarge || declared > reader.length) reader.find('CFB_SIZE_TOO_LARGE', path);
    const chain = reader.walk(e.start, id, Math.ceil(Math.min(declared, reader.sectorLimit * ss) / ss), reader.fat, reader.owner, reader.seen, reader.sectorLimit, (sid, owner, stamp) => reader.acceptData(sid, owner, stamp));
    reader.chainEnd(chain, path, '');
    return finish(e, path, chain, reader.layout(chain.sids, declared, ss, (sid, want) => reader.fatPlace(sid, want)), false);
  };

  const chains = new Map();
  const entries = [];
  const streams = new Map();
  const index = new Map();
  const make = (e, path, c) => ({
    path,
    name: e.name,
    type: e.type,
    sid: e.sid,
    size: c ? c.size : 0,
    declaredSize: c ? e.declared : 0,
    mini: c ? c.mini : false,
    complete: c ? c.complete : true,
    holes: c ? c.holes : [],
    clsid: e.clsid
  });
  for (const { raw: e, path } of tree.ordered) {
    const c = e.type === 'stream' ? plan(e, path) : null;
    const entry = make(e, path, c);
    if (e.type === 'root') {
      entry.size = container.size;
      entry.declaredSize = e.declared;
      entry.complete = !needsMini || (container.size === e.declared && container.holes.length === 0);
    }
    if (c) {
      chains.set(entry, c);
      streams.set(path, entry);
    }
    entries.push(entry);
    const key = path.toUpperCase();
    if (!index.has(key)) index.set(key, entry);
  }

  const orphans = [];
  const truncatedBefore = reader.truncated;
  reader.quiet = true;
  for (const e of tree.orphans) {
    const c = plan(e, e.name);
    if (c.shared || (!c.sids.length && e.declared > 0)) continue;
    const entry = make(e, e.name, c);
    chains.set(entry, c);
    orphans.push(entry);
  }
  reader.quiet = false;
  reader.truncated = truncatedBefore;
  if (orphans.length) reader.find('CFB_DIR_ORPHAN', '', `${orphans.length} streams`);
  if (reader.truncated) reader.find('CFB_TRUNCATED');

  const readMini = (c) => {
    const out = new Uint8Array(c.size);
    for (let k = 0; k < c.sids.length; k++) {
      const from = k * MINI_SIZE;
      if (from >= c.size) break;
      const want = Math.min(MINI_SIZE, c.size - from);
      let pos = c.sids[k] * MINI_SIZE;
      let done = 0;
      while (done < want) {
        const within = pos % ss;
        const take = Math.min(want - done, ss - within);
        const sid = container.sids[Math.floor(pos / ss)];
        if (sid !== undefined) {
          const have = reader.available(sid, within, take);
          const at = reader.offset(sid) + within;
          if (have > 0) out.set(bytes.subarray(at, at + have), from + done);
        }
        done += take;
        pos += take;
      }
    }
    return out;
  };

  const find = (path) => (typeof path === 'string' ? index.get(path.toUpperCase()) || null : null);

  const read = (target) => {
    let entry = null;
    if (typeof target === 'string') entry = streams.get(target) || find(target);
    else if (target && chains.has(target)) entry = target;
    const c = entry ? chains.get(entry) : null;
    if (!c) return null;
    const out = c.mini ? readMini(c) : reader.readChainBytes(c.sids, c.size);
    for (const [a, b] of c.holes) out.fill(0, a, b);
    return { bytes: out, complete: c.complete, holes: c.holes.map((h) => h.slice()) };
  };

  return { ok: true, version: header.major, sectorSize: ss, findings: reader.findings, entries, streams, orphans, find, read };
}
