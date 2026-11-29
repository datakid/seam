import { readCfb } from './read.js';
import { notSupportedResult } from '../report.js';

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

export function reachResult(identity, bytes) {
  if (!MINE.has(identity.kind)) return null;
  return notSupportedResult(legacyIdentity(identity, readCfb(bytes)));
}
