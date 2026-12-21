import { net } from 'electron';
import { isNewer } from './version';

const REPO = 'papura-octavian/Media-Saver';
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

// Old versions stop working when YouTube changes, so the app says when a newer one exists.
// It only reads the public release list; nothing is downloaded or installed without the user.
export async function checkForUpdate(currentVersion: string): Promise<string | null> {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) return null;
    const { tag_name: tag } = (await res.json()) as { tag_name?: string };
    const latest = tag?.replace(/^v/, '');
    return latest && isNewer(latest, currentVersion) ? latest : null;
  } catch {
    return null;
  }
}
