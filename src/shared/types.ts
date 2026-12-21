export type OutputFormat = 'mp3' | 'mp4';
// 'default' lets yt-dlp pick its own client mix, which is what keeps working when YouTube changes things.
export type YoutubeClient = 'default' | 'android' | 'web' | 'ios' | 'tv';
export type CookiesBrowser = 'chrome' | 'edge' | 'firefox' | 'brave';

export type Mp3BitrateKbps = 128 | 192 | 256 | 320;

export type DownloadOptions = {
  destinationDir: string;
  format: OutputFormat;
  mp3BitrateKbps?: Mp3BitrateKbps;
  youtubeClient: YoutubeClient;
  useCookiesFromBrowser: boolean;
  cookiesBrowser?: CookiesBrowser;
  userAgent?: string;
  verbose: boolean;
  // Leave files that are already in the destination alone; off = download and replace them.
  skipExisting: boolean;
};

export type Settings = {
  destinationDir: string;
  format: OutputFormat;
  mp3BitrateKbps: Mp3BitrateKbps;
  youtubeClient: YoutubeClient;
  useCookiesFromBrowser: boolean;
  cookiesBrowser: CookiesBrowser;
  userAgent: string;
  verbose: boolean;
  skipExisting: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  destinationDir: '',
  format: 'mp3',
  mp3BitrateKbps: 192,
  youtubeClient: 'default',
  useCookiesFromBrowser: false,
  cookiesBrowser: 'chrome',
  userAgent: '',
  verbose: false,
  skipExisting: true
};

export type ProgressSnapshot = {
  title?: string;
  percent?: number; // 0..100
  speed?: string; // "1.2MiB/s"
  etaSeconds?: number;
  eta?: string; // "00:32"
  itemIndex?: number; // 1-based
  itemCount?: number;
  // 'checking' while comparing a playlist with the files on disk,
  // 'processing' while FFmpeg merges, converts or embeds after the download itself reached 100%.
  stage?: 'checking' | 'download' | 'processing';
};

export type JobStatus = 'idle' | 'running' | 'cancelling' | 'cancelled' | 'finished' | 'error';

export type DownloadEvent =
  | { type: 'status'; status: JobStatus; message?: string; outputDir?: string }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; message: string }
  | { type: 'progress'; progress: ProgressSnapshot }
  | { type: 'finished' }
  | { type: 'error'; message: string };



