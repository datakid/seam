import { salvage } from './salvage.js';
import { verifyPackage } from './verify.js';
import { TIER_STRUCTURAL } from './tiers.js';

const SOURCE_LIMIT = 32 * 1024 * 1024;

export const OFFER_ROLES = Object.freeze({ output: 'mostComplete', extraOutput: 'mostLikelyToOpen' });

export async function cleanCandidate(sources, family, name, env) {
  let total = 0;
  for (const text of sources.values()) {
    total += typeof text === 'string' ? text.length : 0;
    if (total > SOURCE_LIMIT) return null;
  }
  const built = salvage(sources, family, name);
  if (!built.ok) return null;
  const verdict = await verifyPackage(built.bytes, env, { key: built.key, ext: built.key });
  if (!verdict.ok) return null;
  return { output: { bytes: built.bytes, name: built.name, mime: built.mime }, tier: TIER_STRUCTURAL };
}

export async function offerSecond(ctx, sources, env, extraOutput) {
  if (extraOutput) return { extraOutput, offers: OFFER_ROLES };
  const clean = await cleanCandidate(sources, ctx.family, ctx.baseName, env);
  if (!clean) return { extraOutput: null, offers: null };
  return { extraOutput: clean.output, offers: OFFER_ROLES };
}
