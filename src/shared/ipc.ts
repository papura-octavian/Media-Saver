import type { DownloadEvent, DownloadOptions, Settings } from './types';

export type IpcStartSingleArgs = { url: string; options: DownloadOptions };
export type IpcStartBatchArgs = { urls: string[]; options: DownloadOptions };

export type IpcChooseTxtResult =
  | { cancelled: true }
  | { cancelled: false; filePath: string; urls: string[] };

export type IpcChooseFolderResult =
  | { cancelled: true }
  | { cancelled: false; folderPath: string };

export type IpcApi = {
  chooseDestinationFolder(): Promise<IpcChooseFolderResult>;
  chooseTxtFile(): Promise<IpcChooseTxtResult>;
  startSingle(args: IpcStartSingleArgs): Promise<void>;
  startBatch(args: IpcStartBatchArgs): Promise<void>;
  cancelCurrent(): Promise<void>;
  openFolder(folderPath: string): Promise<void>;

  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;

  // Version number of a newer release, or null when up to date (or offline).
  checkForUpdate(): Promise<string | null>;
  openReleasesPage(): Promise<void>;

  onEvent(handler: (evt: DownloadEvent) => void): () => void;
};

declare global {
  interface Window {
    mediaSaver: IpcApi;
  }
}
