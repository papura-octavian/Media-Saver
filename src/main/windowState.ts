import { app, screen, type BrowserWindow, type Rectangle } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

type WindowState = { bounds: Partial<Rectangle> & { width: number; height: number }; maximized: boolean };

const statePath = () => path.join(app.getPath('userData'), 'window-state.json');

export async function loadWindowState(): Promise<WindowState> {
  // On small or strongly scaled displays the default size would not fit.
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const fallback = { bounds: { width: Math.min(980, width), height: Math.min(760, height) }, maximized: false };
  try {
    const saved = JSON.parse(await fs.promises.readFile(statePath(), 'utf-8')) as { bounds: Rectangle; maximized: boolean };
    const { x, y, width: w, height: h } = saved.bounds;
    if (![x, y, w, h].every(Number.isFinite)) return fallback;
    // The monitor it was on may be gone or have a different resolution now.
    const area = screen.getDisplayMatching(saved.bounds).workArea;
    const bounds = { width: Math.min(w, area.width), height: Math.min(h, area.height), x, y };
    bounds.x = Math.min(Math.max(x, area.x), area.x + area.width - bounds.width);
    bounds.y = Math.min(Math.max(y, area.y), area.y + area.height - bounds.height);
    return { bounds, maximized: !!saved.maximized };
  } catch {
    return fallback;
  }
}

export function trackWindowState(win: BrowserWindow) {
  win.on('close', () => {
    try {
      fs.writeFileSync(statePath(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      // Not worth blocking the exit for.
    }
  });
}
