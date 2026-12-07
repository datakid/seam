import { readCfb } from '../cfb/read.js';
import { readPpt } from './ppt.js';
import { buildPptx } from './pptx.js';
import { verifyPackage } from '../verify.js';
import { TIER_STRUCTURAL } from '../tiers.js';
import { CHIPS } from '../identify.js';
import { finding, detectedLabel, baseName } from '../report.js';
import { copy } from '../../copy.js';

const IDENTITY = { kind: 'LEGACY_PPT', ext: '.ppt' };
const STREAM = 'POWERPOINT DOCUMENT';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function detected() {
  return { kind: IDENTITY.kind, chip: CHIPS.LEGACY_PPT, label: detectedLabel(IDENTITY, null) };
}

function resultOf(outcome, findings, sentence, extra) {
  return { outcome, detected: detected(), findings, sentence, output: null, extraOutput: null, preview: null, verified: false, ...extra };
}

const DUAL = 'PP97_DUALSTORAGE/PowerPoint Document';

function streamTarget(cfb) {
  if (cfb.find(DUAL)) return DUAL;
  if (cfb.find('PowerPoint Document')) return 'PowerPoint Document';
  return cfb.orphans.find((entry) => entry.name.toUpperCase() === STREAM) || null;
}

function isEncrypted(cfb) {
  if (cfb.find('EncryptedSummary')) return true;
  const current = cfb.read('Current User');
  if (!current || current.bytes.length < 16) return false;
  const b = current.bytes;
  return ((b[12] | (b[13] << 8) | (b[14] << 16) | (b[15] << 24)) >>> 0) === 0xf3d1c4df;
}

export async function pptResult(input, bytes, env) {
  const cfb = readCfb(bytes);
  if (!cfb.ok) return null;
  const target = streamTarget(cfb);
  if (!target) return null;
  const stream = cfb.read(target);
  if (!stream) return null;
  if (target !== DUAL && (cfb.find('Text_Content') || cfb.find('PersistentStorage Directory'))) return resultOf('failed', [finding('PPT_VERSION_95')], copy.sentences.failed(copy.reasons.ppt95), {});
  if (isEncrypted(cfb)) return resultOf('notSupported', [finding('PPT_ENCRYPTED')], copy.detection.LEGACY_PPT_ENCRYPTED, {});
  const read = readPpt(stream);
  const findings = read.findings.map((f) => finding(f.code, null, { n: f.n, count: f.count }));
  if (read.findings.some((f) => f.code === 'PPT_ENCRYPTED')) return resultOf('notSupported', findings, copy.detection.LEGACY_PPT_ENCRYPTED, {});
  if (!read.slides.some((slide) => slide.title || slide.paragraphs.length > 0)) return resultOf('failed', findings, copy.sentences.failed(copy.reasons.nothing), {});
  const bytesOut = buildPptx(read.slides);
  const verdict = await verifyPackage(bytesOut, env, { key: 'pptx', ext: 'pptx' });
  if (!verdict.ok) return resultOf('failed', findings, copy.sentences.failed(copy.reasons.verify), {});
  findings.push(finding('SALVAGE_TEXT_ONLY'));
  return resultOf('salvaged', findings, copy.sentences.legacyText, {
    output: { bytes: bytesOut, name: `${baseName(input.name)} (salvaged text).pptx`, mime: PPTX_MIME },
    verified: true,
    tier: TIER_STRUCTURAL
  });
}
