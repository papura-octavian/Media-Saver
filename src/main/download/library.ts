import path from 'node:path';
import fs from 'node:fs/promises';
import { readdirSync } from 'node:fs';

// The destination folder itself is the record of what was already downloaded: yt-dlp writes the video URL into
// the tags of every file (--embed-metadata). No separate history file can get out of sync, deleted songs are
// downloaded again, and files saved by older versions of the app are recognised too.

const MAX_TAG_BYTES = 32 * 1024 * 1024;

export function videoIdFromUrl(url: string): string | null {
  const m = url.match(/(?:[?&]v=|youtu\.be\/|youtube\.com\/(?:shorts|live|embed)\/)([\w-]{11})(?![\w-])/i);
  return m ? m[1]! : null;
}

async function readAt(fh: fs.FileHandle, position: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await fh.read(Buffer.alloc(length), 0, length, position);
  return buffer.subarray(0, bytesRead);
}

// Only the URL tag is matched. Searching for any YouTube link would also hit the ones in video descriptions.
async function readMp3Url(fh: fs.FileHandle): Promise<string | null> {
  const header = await readAt(fh, 0, 10);
  if (header.length < 10 || header.toString('latin1', 0, 3) !== 'ID3') return null;
  const size = (header[6]! << 21) | (header[7]! << 14) | (header[8]! << 7) | header[9]!;
  const find = (b: Buffer) => b.toString('latin1').match(/(?:purl|comment)\0(https?:\/\/[^\0]+)/)?.[1] ?? null;
  // The text tags normally come before the cover image, so the first few KB are enough.
  const firstChunk = Math.min(size, 64 * 1024);
  const early = find(await readAt(fh, 10, firstChunk));
  if (early || size <= firstChunk) return early;
  return find(await readAt(fh, 10, Math.min(size, MAX_TAG_BYTES)));
}

async function readMp4Url(fh: fs.FileHandle): Promise<string | null> {
  const { size: fileSize } = await fh.stat();
  let pos = 0;
  while (pos + 8 <= fileSize) {
    const h = await readAt(fh, pos, 16);
    if (h.length < 8) return null;
    let size = h.readUInt32BE(0);
    if (size === 1 && h.length === 16) size = Number(h.readBigUInt64BE(8));
    else if (size === 0) size = fileSize - pos;
    if (size < 8) return null;
    if (h.toString('latin1', 4, 8) === 'moov') {
      const moov = (await readAt(fh, pos, Math.min(size, MAX_TAG_BYTES))).toString('latin1');
      return moov.match(/\xa9cmt[\s\S]{4}data[\s\S]{8}(https?:\/\/[\w./?=&%-]+)/)?.[1] ?? null;
    }
    pos += size;
  }
  return null;
}

export async function readVideoId(filePath: string): Promise<string | null> {
  let fh: fs.FileHandle | undefined;
  try {
    fh = await fs.open(filePath, 'r');
    const url = /\.mp3$/i.test(filePath) ? await readMp3Url(fh) : await readMp4Url(fh);
    return url ? videoIdFromUrl(url) : null;
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

export type FolderIndex = {
  ids: Set<string>;
  // Lower-cased names of files without a video id in their tags; those can only be matched by name.
  untaggedNames: Set<string>;
};

const cache = new Map<string, { mtimeMs: number; size: number; id: string | null }>();

export async function scanFolder(dir: string, ext: string): Promise<FolderIndex> {
  const index: FolderIndex = { ids: new Set(), untaggedNames: new Set() };
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith(`.${ext}`));
  } catch {
    return index; // the folder does not exist yet
  }

  const scanOne = async (name: string) => {
    const filePath = path.join(dir, name);
    const st = await fs.stat(filePath).catch(() => null);
    if (!st?.isFile() || st.size === 0) return;
    let entry = cache.get(filePath);
    if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
      entry = { mtimeMs: st.mtimeMs, size: st.size, id: await readVideoId(filePath) };
      cache.set(filePath, entry);
    }
    if (entry.id) index.ids.add(entry.id);
    else index.untaggedNames.add(name.toLowerCase());
  };

  for (let i = 0; i < names.length; i += 16) await Promise.all(names.slice(i, i + 16).map(scanOne));
  return index;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// yt-dlp saves as "Title [id].ext". Drop the id when the plain name is free or belongs to the same video.
// If a different video already uses that title, the id stays, so neither file is lost.
export async function dropIdFromName(filePath: string, id: string): Promise<string> {
  const ext = path.extname(filePath);
  const suffix = ` [${id}]${ext}`;
  if (!id || !filePath.endsWith(suffix)) return filePath;
  const target = filePath.slice(0, -suffix.length) + ext;

  const taken = await fs.access(target).then(() => true, () => false);
  if (taken && (await readVideoId(target)) !== id) return filePath;

  // Antivirus scanners can hold a new file open for a moment.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(filePath, target);
      return target;
    } catch {
      await pause(150);
    }
  }
  return filePath;
}

// Finished files of this video that were there before the current download started.
export function listFinished(dir: string, id: string, ext: string): Set<string> {
  try {
    return new Set(readdirSync(dir).filter((n) => n.endsWith(` [${id}].${ext}`)));
  } catch {
    return new Set();
  }
}

// After a cancel: remove "Title [id].f137.mp4.part", its "-FragN"/".ytdl" companions, the thumbnail and any
// half-converted file. Matched by id because yt-dlp drops diacritics from the file names in its progress lines.
export async function removePartials(dir: string, id: string, keep: Set<string>): Promise<void> {
  if (!id) return;
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    if (name.includes(` [${id}].`) && !keep.has(name)) await fs.rm(path.join(dir, name), { force: true }).catch(() => {});
  }
}
