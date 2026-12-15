import { readCfb } from './read.js';
import { notSupportedResult } from '../report.js';
import { repairOdf } from '../odf/repair.js';
import { repairFlatOdf } from '../odf/flat.js';
import { xlsResult } from '../legacy/xls-route.js';
import { salvageDoc } from './legacy.js';
import { pptResult } from '../legacy/ppt-result.js';

const MINE = new Set(['LEGACY_DOC', 'LEGACY_XLS', 'LEGACY_PPT', 'CFB_UNKNOWN']);

const KINDS = [
  [['EncryptedPackage'], { kind: 'ENCRYPTED_OOXML' }],
  [['WordDocument'], { kind: 'LEGACY_DOC', ext: '.doc' }],
  [['Workbook', 'Book'], { kind: 'LEGACY_XLS', ext: '.xls' }],
  [['PowerPoint Document'], { kind: 'LEGACY_PPT', ext: '.ppt' }]
];

export function legacyIdentity(identity, cfb) {
  if (!cfb.ok) return identity;
  const orphan = (name) => cfb.orphans.some((o) => o.name.toUpperCase() === name.toUpperCase());
  const stream = (name) => (cfb.find(name) && cfb.find(name).type === 'stream') || orphan(name);
  for (const [names, found] of KINDS) if (names.some(stream)) return found;
  return cfb.findings.length ? identity : { kind: 'CFB_UNKNOWN' };
}

export async function reachResult(identity, bytes, input = null, env = null, transfer = null) {
  if (identity.kind === 'ODF' && identity.flat && input && env) return repairFlatOdf(identity, bytes, input, env);
  if (identity.kind === 'ODF' && input && env) return repairOdf(identity, bytes, input, env, transfer);
  if (!MINE.has(identity.kind)) return null;
  const cfb = readCfb(bytes);
  const resolved = legacyIdentity(identity, cfb);
  if (resolved.kind === 'LEGACY_DOC' && input && env) return salvageDoc(resolved, cfb, input, env);
  if (resolved.kind === 'LEGACY_XLS' && input && env) return xlsResult(resolved, cfb, input, env);
  if (resolved.kind === 'LEGACY_PPT' && input && env) {
    const deck = await pptResult(input, bytes, env);
    if (deck) return deck;
  }
  return notSupportedResult(resolved);
}
