import { fileURLToPath } from 'node:url';
import { dirname, resolve, join, extname } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, linkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { damage, KINDS, caseSeed, hashString } from '../damage.mjs';
import { recall } from '../text-extract.mjs';
import { unzipSync, strFromU8 } from '../../vendor/fflate.module.js';
import { paragraphsOf } from '../../js/core/odf/salvage.js';
import { runSeam } from '../run-seam.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const step = args[0] && !args[0].startsWith('--') ? args[0] : 'all';
const work = resolve(root, flag('work', 'results/work/reach/odf-damage'));
const seeds = Number(flag('seeds', '2'));
const sample = Number(flag('sample', '0.5'));
const pinnedList = flag('pinned', null);
const pinnedRoot = `${resolve(flag('pinned-root', '/home/claude/refs/lo'))}/`;
const fixtureDir = join(root, 'corpus/cache/reach/odf-gen');
const CHUNK = 40;
const fixtures = JSON.parse(readFileSync(join(root, 'corpus/reach/manifest.json'), 'utf8')).filter((f) => existsSync(join(fixtureDir, `${f.id}.${f.ext}`)));
const fixturePath = (f) => join(fixtureDir, `${f.id}.${f.ext}`);

function readJsonl(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    out[row.file] = row;
  }
  return out;
}

function tokensOf(bytes) {
  let files;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'content.xml' });
  } catch {
    return [];
  }
  if (!files['content.xml']) return [];
  let text;
  try {
    text = strFromU8(files['content.xml']);
  } catch {
    return [];
  }
  const tokens = [];
  for (const line of paragraphsOf(text)) for (const t of line.split(/\s+/)) if (t) tokens.push(t);
  return tokens;
}

function make() {
  const files = join(work, 'files');
  rmSync(files, { recursive: true, force: true });
  mkdirSync(files, { recursive: true });
  const cases = {};
  const sorted = fixtures.slice().sort((a, b) => a.id.localeCompare(b.id));
  for (const f of sorted) {
    const bytes = new Uint8Array(readFileSync(fixturePath(f)));
    for (const kind of KINDS) {
      for (let index = 0; index < seeds; index++) {
        const id = `${f.id}__${kind}__${index}`;
        if (hashString(id) % 100000 >= sample * 100000) continue;
        const seed = caseSeed(f.id, kind, index);
        const other = kind === 'concat' ? sorted[hashString(id) % sorted.length] : null;
        const options = other ? { other: new Uint8Array(readFileSync(fixturePath(other))) } : null;
        const out = damage(bytes, kind, seed, options);
        writeFileSync(join(files, `${id}.${f.ext}`), out.bytes);
        cases[id] = { source: f.id, otherId: other ? other.id : null, ext: f.ext, kind, seedIndex: index, seed };
      }
    }
  }
  writeFileSync(join(work, 'cases.json'), JSON.stringify(cases));
  const healthy = join(work, 'healthy');
  rmSync(healthy, { recursive: true, force: true });
  mkdirSync(healthy, { recursive: true });
  for (const f of fixtures) linkSync(fixturePath(f), join(healthy, `${f.id}.${f.ext}`));
  if (pinnedList) {
    const pinned = join(work, 'pinned');
    rmSync(pinned, { recursive: true, force: true });
    mkdirSync(pinned, { recursive: true });
    const map = {};
    readFileSync(pinnedList, 'utf8').split('\n').filter(Boolean).forEach((path, i) => {
      const id = `lo-${String(i).padStart(5, '0')}`;
      linkSync(path, join(pinned, `${id}${extname(path)}`));
      map[id] = path;
    });
    writeFileSync(join(work, 'pinned.json'), JSON.stringify(map));
  }
  console.log(`${Object.keys(cases).length} damaged cases from ${fixtures.length} fixtures`);
}

function idsIn(dir) {
  return readdirSync(dir).filter((n) => !n.startsWith('.')).map((n) => n.replace(/\.[^.]+$/, '')).sort();
}

function savedCases(output) {
  const path = join(output, 'seam.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).cases : {};
}

async function attempt(input, output, only) {
  try {
    await runSeam({ input, output, pages: 1, resume: true, timeoutMs: 60000, only });
    return true;
  } catch {
    return false;
  }
}

function markCrashed(output, id) {
  const path = join(output, 'seam.json');
  const payload = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { cases: {} };
  payload.cases[id] = { id, outcome: 'timeout', findings: [], outputs: {}, harness: 'the browser closed while Seam worked on this file' };
  writeFileSync(path, JSON.stringify(payload, null, 2));
}

async function seam() {
  for (const set of ['healthy', 'files', 'pinned']) {
    const input = join(work, set);
    if (!existsSync(input)) continue;
    const output = join(work, `seam-${set}`);
    const all = idsIn(input);
    for (let i = 0; i < all.length; i += CHUNK) {
      const done = savedCases(output);
      const chunk = all.slice(i, i + CHUNK).filter((id) => !done[id]);
      if (!chunk.length) continue;
      if (await attempt(input, output, chunk)) continue;
      for (const id of chunk) {
        if (savedCases(output)[id]) continue;
        if (!(await attempt(input, output, [id]))) markCrashed(output, id);
      }
    }
    const counts = {};
    for (const c of Object.values(savedCases(output))) counts[c.outcome] = (counts[c.outcome] || 0) + 1;
    console.log(set, JSON.stringify(counts));
  }
}

function judge() {
  const lists = [];
  for (const set of ['healthy', 'files', 'pinned']) {
    const outDir = join(work, `seam-${set}`, 'outputs');
    if (existsSync(outDir)) lists.push(...readdirSync(outDir).map((n) => join(outDir, n)));
  }
  const seamFiles = JSON.parse(readFileSync(join(work, 'seam-files', 'seam.json'), 'utf8')).cases;
  const cases = JSON.parse(readFileSync(join(work, 'cases.json'), 'utf8'));
  for (const [id, s] of Object.entries(seamFiles)) if (s.outcome === 'noProblems' && cases[id]) lists.push(join(work, 'files', `${id}.${cases[id].ext}`));
  for (const f of fixtures) lists.push(join(work, 'healthy', `${f.id}.${f.ext}`));
  const listPath = join(work, 'judge-list.txt');
  writeFileSync(listPath, lists.join('\n') + '\n');
  const run = spawnSync('python3', [join(root, 'tools/reach/odf-reference.py'), join(work, 'lo.jsonl'), `@${listPath}`], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`odf-reference.py exited ${run.status}`);
}

function labelOf(outcome) {
  return outcome === 'failed' ? 'unrecoverable' : outcome;
}

function median(values) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function report() {
  const lo = readJsonl(join(work, 'lo.jsonl'));
  const loOf = (path) => (lo[path] ? { load: lo[path].load } : null);
  const rows = [];
  const pristine = new Map();
  const pristineOf = (id) => {
    if (!pristine.has(id)) {
      const f = fixtures.find((x) => x.id === id);
      pristine.set(id, tokensOf(new Uint8Array(readFileSync(fixturePath(f)))));
    }
    return pristine.get(id);
  };

  const healthySeam = JSON.parse(readFileSync(join(work, 'seam-healthy', 'seam.json'), 'utf8')).cases;
  for (const f of fixtures) {
    const s = healthySeam[f.id];
    if (!s) continue;
    rows.push({ id: `reach-odf-gen/${f.id}`, kind: 'odf', healthy: true, label: labelOf(s.outcome), findings: s.findings.map((x) => x.code), judges: { lo: loOf(join(work, 'healthy', `${f.id}.${f.ext}`)), oxml: null }, recall: null });
  }

  if (existsSync(join(work, 'seam-pinned', 'seam.json'))) {
    const map = JSON.parse(readFileSync(join(work, 'pinned.json'), 'utf8'));
    const index = new Map(JSON.parse(readFileSync(join(root, 'corpus/reach/odf.json'), 'utf8')).map((e) => [e.path, e]));
    const pinnedSeam = JSON.parse(readFileSync(join(work, 'seam-pinned', 'seam.json'), 'utf8')).cases;
    for (const [id, path] of Object.entries(map)) {
      const s = pinnedSeam[id];
      if (!s) continue;
      const entry = index.get(path.replace(pinnedRoot, ''));
      const out = s.outputs && s.outputs.output ? join(work, 'seam-pinned', 'outputs', s.outputs.output.file) : null;
      rows.push({ id: entry ? entry.id : `libreoffice-${path}`, kind: 'odf', healthy: Boolean(entry && entry.healthy), label: labelOf(s.outcome), findings: s.findings.map((x) => x.code), judges: { lo: out ? loOf(out) : null, oxml: null }, recall: null });
    }
  }

  const cases = JSON.parse(readFileSync(join(work, 'cases.json'), 'utf8'));
  const seamFiles = JSON.parse(readFileSync(join(work, 'seam-files', 'seam.json'), 'utf8')).cases;
  const damaged = [];
  for (const [id, c] of Object.entries(cases)) {
    const s = seamFiles[id];
    if (!s) continue;
    const inPath = join(work, 'files', `${id}.${c.ext}`);
    const out = s.outputs && s.outputs.output ? join(work, 'seam-files', 'outputs', s.outputs.output.file) : null;
    let tokens = [];
    if (out) tokens = tokensOf(new Uint8Array(readFileSync(out)));
    else if (s.outcome === 'noProblems') tokens = tokensOf(new Uint8Array(readFileSync(inPath)));
    const fromSource = recall(pristineOf(c.source), tokens);
    const fromOther = c.otherId ? recall(pristineOf(c.otherId), tokens) : 0;
    const value = out || s.outcome === 'noProblems' ? Math.round(Math.max(fromSource, fromOther) * 1000) / 1000 : null;
    const row = { id: `reach-odf-damage/${id}`, kind: 'odf', healthy: false, label: labelOf(s.outcome), findings: s.findings.map((x) => x.code), judges: { lo: out ? loOf(out) : null, oxml: null }, recall: value };
    rows.push(row);
    damaged.push({ ...row, damage: c.kind, inputLoad: s.outcome === 'noProblems' ? loOf(inPath) : null, tier: s.tier });
  }

  const outFile = join(root, 'results/work/reach/cases.json');
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, '[\n' + rows.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');

  const healthyRows = rows.filter((r) => r.healthy);
  const falseAlarms = healthyRows.filter((r) => r.label !== 'noProblems');
  const labels = ['noProblems', 'repaired', 'partial', 'salvaged', 'failed', 'unrecoverable', 'notSupported', 'timeout', 'harness-error'];
  const md = [];
  md.push(`Healthy ODF: ${healthyRows.length} files, false alarms ${falseAlarms.length}${falseAlarms.length ? ` (${falseAlarms.map((r) => r.id).join(', ')})` : ''}.`);
  md.push('');
  md.push('| Damage | Cases | No problems | Repaired | Partially repaired | Salvaged | Failed | Not supported | Rejected outputs | Median recall | Recall 1.0 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|');
  const by = new Map();
  for (const d of damaged) {
    if (!by.has(d.damage)) by.set(d.damage, []);
    by.get(d.damage).push(d);
  }
  const line = (name, list) => {
    const count = (l) => list.filter((d) => d.label === l).length;
    const judged = list.filter((d) => d.judges.lo);
    const rejected = judged.filter((d) => d.judges.lo.load !== true);
    const rec = list.filter((d) => typeof d.recall === 'number').map((d) => d.recall);
    const full = rec.filter((r) => r >= 0.999).length;
    md.push(`| ${name} | ${list.length} | ${count('noProblems')} | ${count('repaired')} | ${count('partial')} | ${count('salvaged')} | ${count('failed') + count('unrecoverable') + count('timeout') + count('harness-error')} | ${count('notSupported')} | ${rejected.length} of ${judged.length} | ${rec.length ? median(rec).toFixed(3) : 'n/a'} | ${full} of ${rec.length} |`);
  };
  for (const kind of KINDS) if (by.has(kind)) line(kind, by.get(kind));
  line('all', damaged);
  md.push('');
  const rejected = damaged.filter((d) => d.judges.lo && d.judges.lo.load !== true);
  md.push(`Outputs LibreOffice refuses in a strict load: ${rejected.length}${rejected.length ? ` (${rejected.slice(0, 20).map((d) => `${d.id} ${d.label}`).join(', ')})` : ''}.`);
  const missed = damaged.filter((d) => d.label === 'noProblems' && d.inputLoad && d.inputLoad.load !== true);
  md.push(`Damaged inputs called No problems found that LibreOffice refuses: ${missed.length}${missed.length ? ` (${missed.slice(0, 20).map((d) => d.id).join(', ')})` : ''}.`);
  const unjudged = damaged.filter((d) => (d.label === 'repaired' || d.label === 'partial' || d.label === 'salvaged') && !d.judges.lo);
  md.push(`Outputs not judged: ${unjudged.length}.`);
  const counts = {};
  for (const d of damaged) counts[d.label] = (counts[d.label] || 0) + 1;
  md.push(`Labels: ${labels.filter((l) => counts[l]).map((l) => `${l} ${counts[l]}`).join(', ')}.`);
  const recByLabel = {};
  for (const l of ['noProblems', 'repaired', 'partial', 'salvaged']) {
    const rec = damaged.filter((d) => d.label === l && typeof d.recall === 'number').map((d) => d.recall);
    if (rec.length) recByLabel[l] = median(rec).toFixed(3);
  }
  md.push(`Median recall by label: ${Object.entries(recByLabel).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  const text = md.join('\n') + '\n';
  writeFileSync(join(work, 'summary.md'), text);
  process.stdout.write(text);
  console.log(`wrote ${rows.length} rows to results/work/reach/cases.json`);
}

if (step === 'make' || step === 'all') make();
if (step === 'seam' || step === 'all') await seam();
if (step === 'judge' || step === 'all') judge();
if (step === 'report' || step === 'all') report();
