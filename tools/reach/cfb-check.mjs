import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { compareOne } from './cfb-compare.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = join(root, 'corpus', 'cache', 'reach', 'cfb');
const args = process.argv.slice(2);
const noDownload = args.includes('--no-download');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pathOf = (e) => join(dir, `${e.id}`);

async function download(url) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      last = error;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last;
}

async function fetchAll(entries) {
  mkdirSync(dir, { recursive: true });
  const bad = [];
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < entries.length) {
      const e = entries[next++];
      const target = pathOf(e);
      if (existsSync(target) && sha(readFileSync(target)) === e.sha256) continue;
      if (noDownload) {
        bad.push(`${e.id}: not in the cache`);
        continue;
      }
      try {
        const bytes = await download(e.url);
        if (sha(bytes) !== e.sha256) bad.push(`${e.id}: hash changed`);
        else writeFileSync(target, bytes);
      } catch (error) {
        bad.push(`${e.id}: ${error.message}`);
      }
    }
  }));
  return bad;
}

function reference(entries) {
  const out = join(root, 'corpus', 'cache', 'reach', 'cfb-reference.jsonl');
  const lines = [];
  for (let i = 0; i < entries.length; i += 200) {
    const files = entries.slice(i, i + 200).map(pathOf);
    lines.push(execFileSync('python3', ['-I', join(root, 'tools', 'reach', 'cfb-reference.py'), ...files], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  }
  writeFileSync(out, lines.join(''));
  return new Map(lines.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.file, r]));
}

async function main() {
  const entries = JSON.parse(readFileSync(join(root, 'corpus', 'reach', 'cfb.json'), 'utf8'));
  const bad = await fetchAll(entries);
  for (const line of bad) console.error(line);
  const present = entries.filter((e) => existsSync(pathOf(e)));
  let refs = null;
  if (!args.includes('--no-reference')) {
    try {
      refs = reference(present);
    } catch (error) {
      console.error(`reference reader unavailable (python3 with olefile): ${error.message.split('\n')[0]}`);
    }
  }
  const tally = { files: 0, threw: 0, healthy: 0, healthyAgree: 0, healthyQuiet: 0, damaged: 0, damagedOk: 0 };
  const report = [];
  for (const e of present) {
    tally.files++;
    const ref = refs ? refs.get(pathOf(e)) : { file: pathOf(e), open: false };
    const result = compareOne(ref, readFileSync(pathOf(e)));
    if (result.threw) {
      tally.threw++;
      report.push(`THREW ${e.id}: ${result.threw.split('\n')[0]}`);
      continue;
    }
    if (e.healthy) {
      tally.healthy++;
      if (!result.findings.length) tally.healthyQuiet++;
      else report.push(`FALSE ALARM ${e.id}: ${result.findings.join('; ')}`);
      if (refs) {
        if (result.agree) tally.healthyAgree++;
        else report.push(`DISAGREE ${e.id}: ${result.problems.slice(0, 4).join('; ')}`);
      }
    } else {
      tally.damaged++;
      if (result.ok) tally.damagedOk++;
    }
  }
  for (const line of report) console.log(line);
  console.log(JSON.stringify(tally));
  const failed = bad.length || tally.threw || tally.healthyQuiet !== tally.healthy || (refs && tally.healthyAgree !== tally.healthy);
  process.exit(failed ? 1 : 0);
}

await main();
