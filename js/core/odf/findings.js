import { copy } from '../../copy.js';
import { finding as coreFinding } from '../report.js';

export const ODF_SEVERITY = {
  ODF_MIMETYPE_FIXED: 'repaired',
  ODF_MANIFEST_REBUILT: 'repaired',
  ODF_MANIFEST_ENTRY_REMOVED: 'repaired',
  ODF_MANIFEST_ENTRY_ADDED: 'repaired',
  ODF_MANIFEST_ROOT_FIXED: 'repaired',
  ODF_MANIFEST_VERSION_FIXED: 'repaired',
  ODF_NAMESPACE_FIXED: 'repaired',
  ODF_IMAGE_DROPPED: 'loss',
  ODF_STYLES_MISSING: 'loss',
  ODF_MANIFEST_DUPLICATE_REMOVED: 'repaired',
  ODF_ZIP_IRREGULAR: 'repaired',
  ODF_TYPE_FROM_CONTENT: 'noted',
  ODF_SIGNATURE_REMOVED: 'noted',
  ODF_LISTED_MISSING: 'loss',
  ODF_NO_CONTENT: 'loss',
  ODF_FLAT_TYPE_FIXED: 'repaired',
  ODF_FLAT_NO_BODY: 'loss',
  ODF_FLAT_NO_CHECKSUM: 'loss',
  ODF_FLAT_PREFIX_REMOVED: 'repaired'
};

export function odfFinding(code, part = null, data = {}) {
  if (ODF_SEVERITY[code]) return { code, severity: ODF_SEVERITY[code], part, data, text: copy.odf.findings[code](data) };
  return coreFinding(code, part, data);
}
