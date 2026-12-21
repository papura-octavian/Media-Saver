import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { DownloadEvent, DownloadOptions, ProgressSnapshot } from '../../shared/types';
import { findBinaries, prepareYtDlp, type BinaryLocations } from './binaries';
import { dropIdFromName, listFinished, removePartials, scanFolder, videoIdFromUrl, type FolderIndex } from './library';
import { archiveLines, isPlaylistUrl, parseEntry, planPlaylist, type PlaylistEntry } from './playlist';
import { parseLine } from './progressParse';
import { buildDownloadArgs, buildListArgs, isClientBlocked } from './ytdlpArgs';

type WorkerData = { appPath: string; resourcesPath: string; userDataPath: string };
const ctx = workerData as WorkerData;

type Command =
  | { type: 'startSingle'; url: string; options: DownloadOptions }
  | { type: 'startBatch'; urls: string[]; options: DownloadOptions }
  | { type: 'cancel' };

// Internal message for DownloadManager: the running yt-dlp's pid, so the app can kill it on quit.
export type ChildPidMessage = { type: 'childPid'; pid: number | null };

function emit(evt: DownloadEvent) {
  parentPort?.postMessage(evt);
}

function setChild(child: ChildProcessWithoutNullStreams | null) {
  currentChild = child;
  parentPort?.postMessage({ type: 'childPid', pid: child?.pid ?? null } satisfies ChildPidMessage);
}

let cancelRequested = false;
let currentChild: ChildProcessWithoutNullStreams | null = null;

async function killProcessTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
      killer.on('exit', () => resolve());
      killer.on('error', () => resolve());
    });
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {}
}

function classify(line: string): 'debug' | 'info' | 'warn' | 'error' {
  const l = line.toLowerCase();
  if (l.includes('error:')) return 'error';
  if (l.includes('warning:')) return 'warn';
  return 'debug';
}

// Resolve binaries and refresh yt-dlp as soon as the worker starts, so it is ready by the time the user hits Start.
const binariesReady: Promise<BinaryLocations> = (async () => {
  const bins = await findBinaries(ctx.resourcesPath, ctx.appPath);
  const ytDlpPath = await prepareYtDlp(bins.ytDlpPath, ctx.userDataPath, (level, message) =>
    emit({ type: 'log', level, message })
  );
  return { ...bins, ytDlpPath };
})();
binariesReady.catch(() => {}); // surfaced when a job awaits it

// Runs yt-dlp and hands over its output line by line. Resolves with the exit code; rejects only if it cannot start.
function runYtDlp(exe: string, args: string[], onLine: (line: string) => void): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    setChild(child);

    for (const stream of [child.stdout, child.stderr]) {
      let buf = '';
      stream.setEncoding('utf-8');
      stream.on('data', (chunk: string) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const line of lines) if (line.trim()) onLine(line);
      });
      stream.on('end', () => {
        if (buf.trim()) onLine(buf);
      });
    }

    child.on('error', (err) => {
      setChild(null);
      reject(err);
    });
    child.on('close', (code) => {
      setChild(null);
      resolve(code);
    });
  });
}

type LinkResult = { saved: number; skipped: number; failed: number; outputDir?: string };
type Outer = { itemIndex: number; itemCount: number } | null;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Lists the playlist and compares it with what is on disk. Null when the listing fails: the normal download
// then runs and reports the real error.
async function planLink(bins: BinaryLocations, url: string, options: DownloadOptions) {
  const entries: PlaylistEntry[] = [];
  await runYtDlp(bins.ytDlpPath, buildListArgs(options, url), (line) => {
    const entry = parseEntry(line);
    if (entry) entries.push(entry);
    else emit({ type: 'log', level: 'debug', message: line });
  });
  if (entries.length === 0) return null;

  const folders = new Map<string, FolderIndex>();
  for (const dir of new Set(entries.map((e) => path.dirname(e.filePath)))) {
    folders.set(dir, await scanFolder(dir, options.format));
  }
  return { ...planPlaylist(entries, folders), outputDir: path.dirname(entries[0]!.filePath) };
}

async function downloadLink(bins: BinaryLocations, url: string, options: DownloadOptions, outer: Outer): Promise<LinkResult> {
  if (!/^https?:\/\//i.test(url)) throw new Error(`Invalid URL: ${url}`);
  await fs.mkdir(options.destinationDir, { recursive: true });
  emit({ type: 'log', level: 'info', message: `Starting: ${url}` });

  let skipped = 0;
  let expected: number | undefined;
  let archive = '';

  if (options.skipExisting) {
    if (isPlaylistUrl(url)) {
      emit({ type: 'progress', progress: { stage: 'checking' } });
      const plan = await planLink(bins, url, options);
      if (plan && !cancelRequested) {
        skipped = plan.existing.length;
        expected = plan.missing.length;
        archive = archiveLines([...plan.existing, ...plan.unavailable]);
        const parts = [`${skipped} already downloaded`, `${expected} new`];
        if (plan.unavailable.length) parts.push(`${plan.unavailable.length} private or deleted`);
        emit({ type: 'log', level: 'info', message: `Playlist check: ${parts.join(', ')}.` });
        for (const e of plan.existing) emit({ type: 'log', level: 'debug', message: `Skipped: ${e.title}` });
        if (expected === 0) return { saved: 0, skipped, failed: 0, outputDir: plan.outputDir };
      }
    } else {
      const id = videoIdFromUrl(url);
      if (id && (await scanFolder(options.destinationDir, options.format)).ids.has(id)) {
        emit({ type: 'log', level: 'info', message: `Already downloaded, skipped: ${url}` });
        return { saved: 0, skipped: 1, failed: 0, outputDir: options.destinationDir };
      }
    }
  }
  if (cancelRequested) return { saved: 0, skipped, failed: 0 };

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-saver-'));
  try {
    const archivePath = path.join(tmpDir, 'archive.txt');
    await fs.writeFile(archivePath, archive, 'utf-8');

    let res = await runDownload(bins, url, options, archivePath, expected, outer);
    if (!cancelRequested && res.clientBlocked && options.youtubeClient !== 'default') {
      // YouTube regularly stops serving individual player clients. Finished items are in the archive file,
      // so this second run only fetches what is still missing.
      emit({
        type: 'log',
        level: 'warn',
        message: `YouTube gives the "${options.youtubeClient}" client no usable formats. Retrying with Automatic (you can switch to it in Advanced).`
      });
      const left = expected == null ? undefined : Math.max(1, expected - res.saved);
      const retry = await runDownload(bins, url, { ...options, youtubeClient: 'default' }, archivePath, left, outer);
      res = { ...retry, saved: res.saved + retry.saved, outputDir: retry.outputDir ?? res.outputDir };
    }

    if (!cancelRequested && res.code !== 0) {
      const hint = (res.hint ?? '').replace(/^ERROR:\s*/i, '');
      if (res.saved === 0 && skipped === 0) throw new Error(hint || `yt-dlp exited with code ${res.code}.`);
      // Playlist with some unavailable entries: keep what we got and say so.
      emit({ type: 'log', level: 'warn', message: `Some items could not be downloaded. ${hint}`.trim() });
    }
    const failed = res.code === 0 ? 0 : Math.max(1, res.errors);
    return { saved: res.saved, skipped, failed, outputDir: res.outputDir };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runDownload(
  bins: BinaryLocations,
  url: string,
  options: DownloadOptions,
  archivePath: string,
  expected: number | undefined,
  outer: Outer
) {
  const args = buildDownloadArgs(options, bins.ffmpegPath, archivePath, url);
  if (options.verbose) emit({ type: 'log', level: 'debug', message: `Args: ${args.join(' ')}` });

  // yt-dlp can print dozens of progress lines per second; the UI only needs a few updates.
  let pending: Partial<ProgressSnapshot> | null = null;
  let lastFlush = 0;
  const flush = () => {
    if (!pending) return;
    emit({ type: 'progress', progress: { ...pending, ...outer } });
    pending = null;
    lastFlush = Date.now();
  };
  const queueProgress = (p: Partial<ProgressSnapshot>, immediate = false) => {
    pending = { ...(pending ?? {}), ...p };
    if (immediate || Date.now() - lastFlush >= 200) flush();
  };

  let saved = 0;
  let errors = 0;
  let clientBlocked = false;
  let outputDir: string | undefined;
  let lastError: string | undefined;
  let lastLine: string | undefined;
  let current: { dir: string; id: string; keep: Set<string> } | null = null;
  const renames: Promise<void>[] = [];

  const code = await runYtDlp(bins.ytDlpPath, args, (line) => {
    const parsed = parseLine(line);
    switch (parsed?.kind) {
      case 'progress':
        queueProgress(parsed.progress);
        return;
      case 'item': {
        const dir = path.dirname(parsed.filePath);
        current = { dir, id: parsed.id, keep: listFinished(dir, parsed.id, options.format) };
        const n = saved + errors + 1;
        const position = expected && !outer ? { itemIndex: Math.min(n, expected), itemCount: expected } : {};
        queueProgress({ title: parsed.title, percent: 0, speed: undefined, eta: undefined, stage: 'download', ...position }, true);
        const label = 'itemCount' in position ? ` (${position.itemIndex}/${position.itemCount})` : '';
        emit({ type: 'log', level: 'info', message: `Downloading: ${parsed.title}${label}` });
        return;
      }
      case 'postprocess':
        if (parsed.status === 'started' && parsed.name !== 'MoveFiles') queueProgress({ stage: 'processing', percent: 100 }, true);
        emit({ type: 'log', level: 'debug', message: `${parsed.name}: ${parsed.status}` });
        return;
      case 'saved':
        saved++;
        current = null;
        outputDir = path.dirname(parsed.filePath);
        renames.push(
          dropIdFromName(parsed.filePath, parsed.id).then((finalPath) =>
            emit({ type: 'log', level: 'info', message: `Saved: ${path.basename(finalPath)}` })
          )
        );
        return;
    }

    if (isClientBlocked(line)) clientBlocked = true;
    const level = classify(line);
    if (level === 'error') {
      errors++;
      lastError = line;
    }
    lastLine = line;
    emit({ type: 'log', level, message: line });
  });

  flush();
  await Promise.all(renames);
  if (cancelRequested) {
    // taskkill returns before Windows releases the file handles.
    await new Promise((r) => setTimeout(r, 500));
    // The cast is needed because TypeScript does not see the assignments made inside the callback.
    const unfinished = current as { dir: string; id: string; keep: Set<string> } | null;
    if (unfinished) await removePartials(unfinished.dir, unfinished.id, unfinished.keep);
  }
  return { code, saved, errors, clientBlocked, outputDir, hint: lastError ?? lastLine };
}

function summary(r: LinkResult, failedLinks: number): string {
  if (r.saved === 0 && r.skipped > 0 && r.failed === 0 && failedLinks === 0) {
    return `Everything is already downloaded (${plural(r.skipped, 'file')}).`;
  }
  const parts = [`${plural(r.saved, 'file')} saved`];
  if (r.skipped) parts.push(`${r.skipped} already there`);
  if (r.failed) parts.push(`${plural(r.failed, 'item')} failed`);
  if (failedLinks) parts.push(`${plural(failedLinks, 'link')} failed`);
  return `Done: ${parts.join(', ')}.`;
}

parentPort?.on('message', async (cmd: Command) => {
  if (cmd.type === 'cancel') {
    cancelRequested = true;
    emit({ type: 'log', level: 'warn', message: 'Cancel requested…' });
    if (currentChild?.pid) await killProcessTree(currentChild.pid);
    return;
  }

  cancelRequested = false;
  try {
    const bins = await binariesReady;
    emit({ type: 'log', level: 'debug', message: `yt-dlp: ${bins.ytDlpPath}` });
    emit({ type: 'log', level: 'debug', message: `ffmpeg: ${bins.ffmpegPath}` });

    let total: LinkResult = { saved: 0, skipped: 0, failed: 0 };
    let failedLinks = 0;

    if (cmd.type === 'startSingle') {
      if (!cancelRequested) total = await downloadLink(bins, cmd.url, cmd.options, null);
    } else {
      const urls = [...new Set(cmd.urls.map((u) => u.trim()).filter(Boolean))];
      const dirs = new Set<string>();
      for (let i = 0; i < urls.length && !cancelRequested; i++) {
        const outer = { itemIndex: i + 1, itemCount: urls.length };
        emit({ type: 'progress', progress: { ...outer, percent: 0, title: undefined } });
        try {
          const r = await downloadLink(bins, urls[i]!, cmd.options, outer);
          total.saved += r.saved;
          total.skipped += r.skipped;
          total.failed += r.failed;
          if (r.outputDir) dirs.add(r.outputDir);
        } catch (e) {
          // One bad link should not throw away the rest of the batch.
          failedLinks++;
          const message = e instanceof Error ? e.message : String(e);
          emit({ type: 'log', level: 'error', message: `Failed (${i + 1}/${urls.length}) ${urls[i]}: ${message}` });
        }
      }
      total.outputDir = dirs.size === 1 ? [...dirs][0] : cmd.options.destinationDir;
      if (!cancelRequested && failedLinks === urls.length) {
        throw new Error(`None of the ${urls.length} links could be downloaded. See logs for details.`);
      }
    }

    if (cancelRequested) {
      emit({ type: 'status', status: 'cancelled', message: 'Cancelled.' });
    } else {
      emit({ type: 'status', status: 'finished', message: summary(total, failedLinks), outputDir: total.outputDir });
    }
    emit({ type: 'finished' });
  } catch (e) {
    if (cancelRequested) {
      emit({ type: 'status', status: 'cancelled', message: 'Cancelled.' });
      emit({ type: 'finished' });
      return;
    }
    emit({ type: 'error', message: e instanceof Error ? e.message : 'Unknown worker error' });
  }
});
