import path from 'node:path';
import type { DownloadOptions } from '../../shared/types';
import { ENTRY_TEMPLATE, isMixVideo } from './playlist';

// yt-dlp needs a JavaScript runtime for YouTube. Electron is one: with ELECTRON_RUN_AS_NODE it behaves like Node.
const jsRuntime = process.versions.electron && Number(process.versions.node.split('.')[0]) >= 22 ? process.execPath : null;

// For single videos playlist_title is empty and the extra separator is harmless.
const outputPath = (destinationDir: string, fileName: string) => path.join(destinationDir, '%(playlist_title)s', fileName);

function commonArgs(options: DownloadOptions): string[] {
  const args = ['--no-color', '--encoding', 'utf-8', '--windows-filenames', '--output-na-placeholder', '', '--ignore-errors'];
  if (jsRuntime) args.push('--js-runtimes', `node:${jsRuntime}`);
  if (options.youtubeClient !== 'default') args.push('--extractor-args', `youtube:player_client=${options.youtubeClient}`);
  if (options.useCookiesFromBrowser) {
    if (!options.cookiesBrowser) throw new Error('Cookies browser not set.');
    args.push('--cookies-from-browser', options.cookiesBrowser);
  }
  if (options.userAgent?.trim()) args.push('--user-agent', options.userAgent.trim());
  return args;
}

// Lists a playlist without opening each video: about two seconds, whatever its length.
export function buildListArgs(options: DownloadOptions, url: string): string[] {
  return [
    ...commonArgs(options),
    '--no-warnings',
    '--flat-playlist',
    '-o', outputPath(options.destinationDir, `%(title)s.${options.format}`),
    '--print', ENTRY_TEMPLATE,
    '--', url
  ];
}

export function buildDownloadArgs(options: DownloadOptions, ffmpegPath: string, archivePath: string, url: string): string[] {
  const args = commonArgs(options);
  args.push('--newline', '--no-mtime', '--ffmpeg-location', path.dirname(ffmpegPath), '--concurrent-fragments', '4');
  args.push(options.verbose ? '--verbose' : '--no-warnings');

  // Machine-readable status lines, parsed in progressParse.ts. --print implies --quiet, --progress keeps the bar.
  args.push(
    '--print', 'before_dl:[item] %(id)s\t%(title)s\t%(filename)s',
    '--print', 'after_move:[saved] %(id)s|%(filepath)s',
    '--progress',
    '--progress-template',
    'download:[dl] %(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
    '--progress-template', 'postprocess:[pp] %(progress.postprocessor)s|%(progress.status)s'
  );

  // The id keeps two videos with the same title apart; library.dropIdFromName() removes it afterwards when possible.
  args.push('-o', outputPath(options.destinationDir, '%(title)s [%(id)s].%(ext)s'));
  // Ids listed in this file are skipped without being opened. Finished ones are appended, so a retry resumes.
  args.push('--download-archive', archivePath);
  if (!options.skipExisting) args.push('--force-overwrites');
  if (isMixVideo(url)) args.push('--no-playlist');

  if (options.format === 'mp3') {
    args.push('--extract-audio', '--audio-format', 'mp3', '--audio-quality', `${options.mp3BitrateKbps ?? 192}K`);
  } else {
    args.push(
      '-f',
      // The last two are for videos without any sound.
      'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/bestvideo[height<=1080]+bestaudio/best/bestvideo[height<=1080]/bestvideo',
      '--merge-output-format', 'mp4',
      '--remux-video', 'mp4',
      '--embed-chapters'
    );
  }
  args.push('--embed-thumbnail', '--embed-metadata', '--', url);
  return args;
}

// What yt-dlp says when YouTube gives the chosen player client no usable media.
export function isClientBlocked(line: string): boolean {
  return /requested format is not available|only images are available|drm protected/i.test(line);
}
