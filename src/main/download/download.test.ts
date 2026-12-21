import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dropIdFromName, listFinished, readVideoId, removePartials, scanFolder, videoIdFromUrl } from './library.ts';
import { archiveLines, isPlaylistUrl, parseEntry, planPlaylist, type PlaylistEntry } from './playlist.ts';
import { parseLine } from './progressParse.ts';

const A = 'aaaaaaaaaaa';
const B = 'bbbbbbbbbbb';
const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;

function mp3(id: string | null, { description = '', coverBytes = 0 } = {}): Buffer {
  const text = Buffer.from(
    `TXXX....\0\0\0description\0${description}\0` + (id ? `TXXX....\0\0\0purl\0${watch(id)}\0` : ''),
    'latin1'
  );
  const body = Buffer.concat([Buffer.alloc(coverBytes, 1), text]);
  const n = body.length;
  const size = Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
  return Buffer.concat([Buffer.from('ID3\x04\0\0', 'latin1'), size, body, Buffer.from('audio')]);
}

function box(name: string, content: Buffer): Buffer {
  const h = Buffer.alloc(8);
  h.writeUInt32BE(content.length + 8, 0);
  h.write(name, 4, 'latin1');
  return Buffer.concat([h, content]);
}

function mp4(id: string): Buffer {
  const comment = box('\xa9cmt', box('data', Buffer.concat([Buffer.alloc(8), Buffer.from(watch(id))])));
  return Buffer.concat([box('ftyp', Buffer.from('isom')), box('mdat', Buffer.alloc(5000)), box('moov', comment)]);
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-saver-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('videoIdFromUrl understands every YouTube link shape', () => {
  for (const url of [watch(A), `https://youtu.be/${A}?si=x`, `https://www.youtube.com/shorts/${A}`, `https://youtube.com/watch?list=PL1&v=${A}`]) {
    assert.equal(videoIdFromUrl(url), A, url);
  }
  assert.equal(videoIdFromUrl('https://www.youtube.com/playlist?list=PL123'), null);
});

test('isPlaylistUrl: playlists and channels yes, videos and mixes no', () => {
  assert.equal(isPlaylistUrl('https://youtube.com/playlist?list=PL1&si=x'), true);
  assert.equal(isPlaylistUrl(`${watch(A)}&list=PL1`), true);
  assert.equal(isPlaylistUrl('https://www.youtube.com/@someone'), true);
  assert.equal(isPlaylistUrl(`${watch(A)}&list=RD${A}`), false);
  assert.equal(isPlaylistUrl(`https://youtu.be/${A}`), false);
});

test('readVideoId reads the URL tag, not links in the description', async (t) => {
  const dir = await tempDir(t);
  const write = async (name: string, data: Buffer) => {
    await fs.writeFile(path.join(dir, name), data);
    return path.join(dir, name);
  };
  assert.equal(await readVideoId(await write('1.mp3', mp3(A, { description: `see ${watch(B)}` }))), A);
  assert.equal(await readVideoId(await write('2.mp3', mp3(A, { coverBytes: 200_000 }))), A);
  assert.equal(await readVideoId(await write('3.mp3', mp3(null, { description: watch(B) }))), null);
  assert.equal(await readVideoId(await write('4.mp3', Buffer.from('not tagged'))), null);
  assert.equal(await readVideoId(await write('5.mp4', mp4(A))), A);
  assert.equal(await readVideoId(path.join(dir, 'missing.mp3')), null);
});

test('planPlaylist skips by id even when renamed, by name when untagged, and downloads the rest', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'Renamed by me.mp3'), mp3(A));
  await fs.writeFile(path.join(dir, 'Old Song.mp3'), mp3(null));
  await fs.writeFile(path.join(dir, 'Same Title.mp3'), mp3(B));
  await fs.writeFile(path.join(dir, 'Other Format.mp4'), mp4('fffffffffff'));

  const entry = (id: string, title: string): PlaylistEntry => ({
    extractor: 'Youtube', id, title, filePath: path.join(dir, `${title}.mp3`)
  });
  const plan = planPlaylist(
    [
      entry(A, 'Original'),
      entry('ccccccccccc', 'Old Song'),
      entry('ddddddddddd', 'Same Title'), // different video, same title
      entry('eeeeeeeeeee', '[Private video]'),
      entry('fffffffffff', 'Other Format'),
      entry('fffffffffff', 'Other Format')
    ],
    new Map([[dir, await scanFolder(dir, 'mp3')]])
  );
  assert.deepEqual(plan.existing.map((e) => e.id), [A, 'ccccccccccc']);
  assert.deepEqual(plan.unavailable.map((e) => e.id), ['eeeeeeeeeee']);
  assert.deepEqual(plan.missing.map((e) => e.id), ['ddddddddddd', 'fffffffffff']);
  assert.equal(archiveLines(plan.existing), `youtube ${A}\nyoutube ccccccccccc\n`);
});

test('dropIdFromName never overwrites a different video', async (t) => {
  const dir = await tempDir(t);
  const save = async (id: string) => {
    const p = path.join(dir, `Song [${id}].mp3`);
    await fs.writeFile(p, mp3(id));
    return path.basename(await dropIdFromName(p, id));
  };
  assert.equal(await save(A), 'Song.mp3');
  assert.equal(await save(A), 'Song.mp3'); // same video again: replaced
  assert.equal(await save(B), `Song [${B}].mp3`);
  assert.equal(await readVideoId(path.join(dir, 'Song.mp3')), A);
});

test('parsers handle awkward titles', () => {
  assert.deepEqual(parseEntry(`[entry] Youtube\t${A}\tA | B\tC:\\M\\A ｜ B.mp3`), {
    extractor: 'Youtube', id: A, title: 'A | B', filePath: 'C:\\M\\A ｜ B.mp3'
  });
  assert.equal(parseEntry('ERROR: nope'), null);
  assert.deepEqual(parseLine(`[saved] ${A}|C:\\M\\x|y.mp3`), { kind: 'saved', id: A, filePath: 'C:\\M\\x|y.mp3' });
  assert.deepEqual(parseLine(`[item] ${A}\tA | B\tC:\\M\\x.webm`), { kind: 'item', id: A, title: 'A | B', filePath: 'C:\\M\\x.webm' });
});

test('removePartials deletes only leftovers of the cancelled video', async (t) => {
  const dir = await tempDir(t);
  const write = (name: string) => fs.writeFile(path.join(dir, name), 'x');
  await write(`Aștept [${A}].mp4`); // finished earlier
  const keep = listFinished(dir, A, 'mp4');
  for (const n of [`Aștept [${A}].f605.mp4.part`, `Aștept [${A}].f605.mp4.part-Frag13`, `Aștept [${A}].f605.mp4.ytdl`, `Aștept [${A}].webp`]) await write(n);
  await write(`Other [${B}].mp4`);
  await write('Aștept.mp4');
  await removePartials(dir, A, keep);
  assert.deepEqual((await fs.readdir(dir)).sort(), [`Aștept [${A}].mp4`, 'Aștept.mp4', `Other [${B}].mp4`].sort());
});
