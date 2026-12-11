import { copy } from '../../copy.js';

export const LEGACY_SEVERITY = {
  LEGACY_CONTAINER_DAMAGED: 'noted',
  DOC_TEXT_LOST: 'loss',
  DOC_TEXT_SCANNED: 'loss',
  DOC_TEXT_SHORT: 'loss',
  DOC_CODEPAGE_GUESSED: 'loss',
  DOC_TABLE_OTHER: 'noted',
  DOC_NO_TEXT: 'loss',
  DOC_TEXT_TOO_LARGE: 'loss',
  LEGACY_PREFIX_REMOVED: 'noted',
  LEGACY_HEADER_REBUILT: 'noted'
};

export function legacyFinding(code, part = null, data = {}) {
  return { code, severity: LEGACY_SEVERITY[code], part, data, text: copy.legacy.findings[code](data) };
}
