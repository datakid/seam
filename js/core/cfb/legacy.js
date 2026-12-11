import { readDoc } from '../legacy/doc.js';
import { buildDocx } from '../salvage.js';
import { verifyPackage } from '../verify.js';
import { OUTPUT_MIME, XML_PART_LIMIT } from '../constants.js';
import { TIER_STRUCTURAL } from '../tiers.js';
import { copy } from '../../copy.js';
import { CHIPS } from '../identify.js';
import { baseName, detectedLabel, sentenceFor, finding } from '../report.js';
import { legacyFinding } from './findings.js';

const PREVIEW_LENGTH = 600;
const PARAGRAPH_BYTES = 54;
const HEADROOM = 4096;

function charBytes(c) {
  if (c === 9) return 62;
  if (c === 10) return 61;
  if (c === 38) return 5;
  if (c === 60 || c === 62) return 4;
  return c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
}

function paragraphBytes(text) {
  let bytes = PARAGRAPH_BYTES;
  for (let i = 0; i < text.length; i++) bytes += charBytes(text.charCodeAt(i));
  return bytes;
}

function clipParagraph(text, room) {
  let bytes = PARAGRAPH_BYTES;
  let at = 0;
  for (; at < text.length; at++) {
    const cost = charBytes(text.charCodeAt(at));
    if (bytes + cost > room) break;
    bytes += cost;
  }
  if (at > 0 && at < text.length && text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff) at--;
  return text.slice(0, at);
}

export function fitParagraphs(paragraphs, limit) {
  const room = limit - HEADROOM;
  let used = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const size = paragraphBytes(paragraphs[i]);
    if (used + size > room) {
      const kept = paragraphs.slice(0, i);
      const part = clipParagraph(paragraphs[i], room - used);
      if (part.trim() !== '') kept.push(part);
      return { kept, cut: true };
    }
    used += size;
  }
  return { kept: paragraphs, cut: false };
}

function streamOf(cfb, name) {
  const wanted = name.toUpperCase();
  const entry = cfb.find(name) || cfb.orphans.find((o) => o.name.toUpperCase() === wanted);
  return entry && entry.type !== 'storage' ? cfb.read(entry) : null;
}

function detectedOf(identity) {
  return { kind: identity.kind, chip: CHIPS[identity.kind] || 'UNKNOWN', label: detectedLabel(identity, null) };
}

function outcome(kind, identity, findings, extra = {}) {
  const out = {
    outcome: kind,
    detected: detectedOf(identity),
    findings,
    sentence: extra.sentence || sentenceFor(kind, findings, extra.reason),
    output: extra.output || null,
    extraOutput: null,
    preview: extra.preview || null,
    verified: Boolean(extra.output)
  };
  if (extra.output) out.tier = TIER_STRUCTURAL;
  return out;
}

function failed(identity, findings, reason) {
  return outcome('failed', identity, findings, { sentence: copy.legacy.failed(identity.ext, reason) });
}

function containerFinding(cfb) {
  const out = [];
  const rebuilt = cfb.findings.some((f) => f.code === 'CFB_HEADER_REBUILT');
  let others = 0;
  for (const f of cfb.findings) {
    if (f.code === 'CFB_PREFIX_DATA') out.push(legacyFinding('LEGACY_PREFIX_REMOVED', null, { bytes: Number(f.detail) }));
    else if (f.code === 'CFB_HEADER_REBUILT') out.push(legacyFinding('LEGACY_HEADER_REBUILT'));
    else if (!(rebuilt && (f.code === 'CFB_SIGNATURE' || (f.code === 'CFB_HEADER_FIELD' && f.detail === 'firstDirectorySector')))) others++;
  }
  if (others) out.push(legacyFinding('LEGACY_CONTAINER_DAMAGED', null, { n: others }));
  return out;
}

export async function salvageDoc(identity, cfb, input, env) {
  const rebuilt = cfb.findings.some((f) => f.code === 'CFB_HEADER_REBUILT');
  const read = readDoc({ word: streamOf(cfb, 'WordDocument'), '0Table': streamOf(cfb, '0Table'), '1Table': streamOf(cfb, '1Table') }, { rebuilt });
  const findings = [...containerFinding(cfb), ...read.findings.map((f) => legacyFinding(f.code, f.part || null, f.data || {}))];
  if (read.status === 'encrypted') return outcome('notSupported', identity, [], { sentence: copy.legacy.detection.encrypted(identity.ext) });
  if (read.status !== 'ok') {
    findings.push(legacyFinding('DOC_NO_TEXT'));
    return failed(identity, findings, copy.legacy.reasons.noText);
  }
  const fit = fitParagraphs(read.paragraphs, env.xmlPartLimit || XML_PART_LIMIT);
  if (fit.cut) findings.push(legacyFinding('DOC_TEXT_TOO_LARGE'));
  const bytes = buildDocx(fit.kept);
  const verdict = await verifyPackage(bytes, env, { key: 'docx', ext: 'docx' });
  if (!verdict.ok) {
    findings.push(legacyFinding('DOC_NO_TEXT'));
    return failed(identity, findings, copy.legacy.reasons.verify);
  }
  findings.push(finding('SALVAGE_TEXT_ONLY'));
  return outcome('salvaged', identity, findings, {
    sentence: copy.legacy.salvaged,
    output: { bytes, name: `${baseName(input.name)} (salvaged text).docx`, mime: OUTPUT_MIME.docx },
    preview: fit.kept.join('\n').slice(0, PREVIEW_LENGTH)
  });
}
