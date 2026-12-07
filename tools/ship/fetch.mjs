import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function fetchPinned(entries, dir, budgetMs = 200000) {
  mkdirSync(dir, { recursive: true });
  const queue = [...entries];
  const started = Date.now();
  const stats = { wanted: entries.length, fetched: 0, failed: 0 };
  async function worker() {
    while (queue.length && Date.now() - started < budgetMs) {
      const entry = queue.shift();
      const target = join(dir, entry.id);
      if (existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === entry.sha256) continue;
      try {
        const response = await fetch(entry.url);
        if (!response.ok) throw new Error(String(response.status));
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('sha256');
        writeFileSync(target, bytes);
        stats.fetched++;
      } catch {
        stats.failed++;
      }
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));
  return stats;
}

export function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
