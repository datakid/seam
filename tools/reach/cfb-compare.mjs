import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readCfb } from '../../js/core/cfb/read.js';

const DAMAGED_NAME = /(crash|fuzz|ofz|corrupt|invalid|broken|truncat|malform|poc|bomb|damaged|garbage|zero[-_ ]?byte|empty)/i;
const HASH_NAME = /(^|\/)[0-9a-f]{40}\.[a-z]+$/i;

export function isHealthy(ref) {
  if (!ref.open || !ref.strict) return false;
  if (Object.keys(ref.unreadable || {}).length || (ref.issues || []).length) return false;
  const name = ref.file.split('/').pop();
  return !DAMAGED_NAME.test(name) && !HASH_NAME.test(ref.file);
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function compareOne(ref, bytes) {
  const out = { file: ref.file, threw: null, agree: null, problems: [], findings: [] };
  let cfb;
  try {
    cfb = readCfb(bytes);
  } catch (error) {
    out.threw = String(error && error.stack || error);
    return out;
  }
  out.findings = cfb.findings.map((f) => [f.code, f.path, f.detail].filter(Boolean).join(' '));
  out.ok = cfb.ok;
  if (!ref.open) return out;
  const streams = ref.streams || {};
  const mine = new Set(cfb.streams.keys());
  for (const [path, want] of Object.entries(streams)) {
    const got = cfb.read(path);
    if (!got) {
      out.problems.push(`missing ${JSON.stringify(path)}`);
      continue;
    }
    mine.delete(cfb.find(path) ? cfb.find(path).path : path);
    if (got.bytes.length !== want.size) out.problems.push(`size ${JSON.stringify(path)} ${got.bytes.length} != ${want.size}`);
    else if (sha(got.bytes) !== want.sha256) out.problems.push(`bytes ${JSON.stringify(path)}`);
  }
  for (const path of Object.keys(ref.unreadable || {})) mine.delete(path);
  for (const path of mine) out.problems.push(`extra ${JSON.stringify(path)}`);
  out.agree = out.problems.length === 0;
  return out;
}

function main() {
  const lines = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const verbose = process.argv.includes('--verbose');
  const tally = { files: 0, threw: 0, refOpen: 0, healthy: 0, healthyAgree: 0, strict: 0, strictQuiet: 0, damaged: 0, damagedReadable: 0 };
  const report = [];
  for (const ref of lines) {
    tally.files++;
    const result = compareOne(ref, readFileSync(ref.file));
    if (result.threw) {
      tally.threw++;
      report.push(`THREW ${ref.file}\n  ${result.threw.split('\n').slice(0, 3).join('\n  ')}`);
      continue;
    }
    const healthy = isHealthy(ref);
    if (ref.open) tally.refOpen++;
    if (healthy) {
      tally.healthy++;
      if (result.agree) tally.healthyAgree++;
      else report.push(`DISAGREE ${ref.file}\n  ${result.problems.slice(0, 6).join('\n  ')}`);
      tally.strict++;
      if (!result.findings.length) tally.strictQuiet++;
      else report.push(`FALSE ALARM ${ref.file}\n  ${result.findings.slice(0, 6).join('\n  ')}`);
    } else {
      tally.damaged++;
      if (result.ok) tally.damagedReadable++;
      if (verbose) report.push(`DAMAGED ${ref.file} ok=${result.ok}\n  ref: ${ref.error || ref.strictError || (ref.issues || []).join('; ')}\n  mine: ${result.findings.slice(0, 6).join('; ')}\n  ${result.problems.slice(0, 4).join('\n  ')}`);
    }
  }
  for (const line of report) console.log(line);
  console.log(JSON.stringify(tally));
  process.exit(tally.threw || tally.healthy !== tally.healthyAgree ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
