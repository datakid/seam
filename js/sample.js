import { buildDocx } from './core/salvage.js';
import { zipSync, unzipSync } from '../vendor/fflate.module.js';

export function example() {
  const parts = unzipSync(buildDocx(['Project notes', 'The workshop begins at noon.', 'Bring the latest budget and the slides.']));
  const bytes = zipSync(parts, { level: 0 });
  const offset = new TextDecoder('latin1').decode(bytes).indexOf('workshop');
  if (offset < 0) throw new Error('Sample text missing');
  bytes[offset] ^= 1;
  return bytes;
}
