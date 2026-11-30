import { zipSync } from '../../../vendor/fflate.module.js';

const STORED = new Set(['png', 'jpg', 'jpeg', 'gif', 'zip', 'gz', 'mp3', 'mp4', 'm4a', 'webp', 'jar', 'odt', 'ods', 'odp', 'odg']);

function usableDate(date) {
  if (!date || Number.isNaN(date.getTime())) return new Date();
  const year = date.getFullYear();
  return year < 1980 || year > 2099 ? new Date() : date;
}

export function writeOdf(mime, parts) {
  const files = { mimetype: [new TextEncoder().encode(mime), { level: 0, mtime: usableDate(parts.find((p) => p.name === 'mimetype')?.mtime) }] };
  for (const part of parts) {
    if (part.name === 'mimetype') continue;
    const dot = part.name.lastIndexOf('.');
    const ext = dot === -1 ? '' : part.name.slice(dot + 1).toLowerCase();
    files[part.name] = [part.data, { level: STORED.has(ext) ? 0 : 6, mtime: usableDate(part.mtime) }];
  }
  return zipSync(files);
}
