import path from 'node:path';
import type { FolderIndex } from './library';

export type PlaylistEntry = { extractor: string; id: string; title: string; filePath: string };

// Printed once per entry by the quick listing pass (--flat-playlist). The path goes last: it may contain anything.
export const ENTRY_TEMPLATE = '[entry] %(ie_key|Youtube)s\t%(id)s\t%(title)s\t%(filename)s';

export function parseEntry(line: string): PlaylistEntry | null {
  if (!line.startsWith('[entry] ')) return null;
  const [extractor, id, title, filePath] = line.slice(8).split('\t');
  if (!extractor || !id || filePath == null) return null;
  return { extractor, id, title: title ?? '', filePath };
}

// A video opened from an auto-generated Mix (list=RD…) means "this song", not 50 more.
export function isMixVideo(url: string): boolean {
  return /[?&]v=/.test(url) && /[?&]list=RD/i.test(url);
}

export function isPlaylistUrl(url: string): boolean {
  if (isMixVideo(url)) return false;
  return /[?&]list=/i.test(url) || /youtube\.com\/(?:playlist|channel\/|c\/|user\/|@)/i.test(url);
}

export type PlaylistPlan = {
  existing: PlaylistEntry[];
  unavailable: PlaylistEntry[];
  missing: PlaylistEntry[];
};

export function planPlaylist(entries: PlaylistEntry[], folders: Map<string, FolderIndex>): PlaylistPlan {
  const plan: PlaylistPlan = { existing: [], unavailable: [], missing: [] };
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) continue; // the same video added twice
    seen.add(e.id);
    const folder = folders.get(path.dirname(e.filePath));
    if (folder?.ids.has(e.id) || folder?.untaggedNames.has(path.basename(e.filePath).toLowerCase())) plan.existing.push(e);
    else if (e.title === '[Private video]' || e.title === '[Deleted video]') plan.unavailable.push(e);
    else plan.missing.push(e);
  }
  return plan;
}

// Format of yt-dlp's --download-archive: one "<extractor> <id>" per line.
export function archiveLines(entries: PlaylistEntry[]): string {
  return entries.map((e) => `${e.extractor.toLowerCase()} ${e.id}\n`).join('');
}
