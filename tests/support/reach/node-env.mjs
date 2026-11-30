import { createRequire } from 'node:module';
import { makeWellFormed } from '../../../js/core/xml-check.js';

let saxes = null;

function saxesWellFormed(text) {
  if (!saxes) saxes = createRequire(import.meta.url)('saxes').SaxesParser;
  const parser = new saxes({ xmlns: true });
  let ok = true;
  parser.on('error', () => {
    ok = false;
  });
  try {
    parser.write(text).close();
  } catch {
    ok = false;
  }
  return ok;
}

export const nodeEnv = {
  isWellFormed: makeWellFormed(async (text) => saxesWellFormed(text)),
  progress: () => {}
};
