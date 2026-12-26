// gen-collect picks a freshly downloaded picture or clip out of a download folder. Everything is
// tested in a temporary folder: no browser, no service, no file of the person's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { advice, folders, look, take } from '../skills/atlas-media/media/tools/gen-collect.mjs';

const TOOL = fileURLToPath(new URL('../skills/atlas-media/media/tools/gen-collect.mjs', import.meta.url));
const room = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gen-collect-'));
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

test('a finished file of the asked kind is moved and written in the ledger', async () => {
  const dir = room(), dest = room();
  const since = Date.now() - 50;
  fs.writeFileSync(path.join(dir, 'made by the service.png'), 'picture');
  const res = await take({ kind: 'image', since, to: path.join(dest, 'media', 'shot.png'), service: 'a service', prompt: 'a lighthouse', dirs: [dir], wait: 5, every: 20 });
  assert.equal(res.ok, true);
  assert.equal(res.path, path.join(dest, 'media', 'shot.png'));
  assert.equal(fs.readFileSync(res.path, 'utf8'), 'picture');
  assert.equal(fs.existsSync(path.join(dir, 'made by the service.png')), false);
  const line = JSON.parse(fs.readFileSync(path.join(dest, 'media', 'generated.jsonl'), 'utf8').trim());
  assert.equal(line.service, 'a service');
  assert.equal(line.prompt, 'a lighthouse');
  assert.equal(line.file, 'shot.png');
  assert.equal(line.downloadedAs, 'made by the service.png');
  assert.equal(line.bytes, 7);
});

test('the destination keeps the extension the service chose', async () => {
  const dir = room(), dest = room();
  const since = Date.now() - 50;
  fs.writeFileSync(path.join(dir, 'x.jpg'), 'jpeg');
  const res = await take({ kind: 'image', since, to: path.join(dest, 'shot.png'), service: 's', prompt: 'p', dirs: [dir], wait: 5, every: 20 });
  assert.equal(res.path, path.join(dest, 'shot.jpg'));
});

test('a file that was there before the mark is never touched, even saved again after it', async () => {
  const dir = room(), dest = room();
  const mine = path.join(dir, 'holiday.png');
  fs.writeFileSync(mine, 'the person\'s own');
  await pause(60);
  const since = Date.now();
  if (fs.statSync(mine).birthtimeMs > 0) fs.appendFileSync(mine, ', edited');
  const res = await take({ kind: 'image', since, to: path.join(dest, 'shot.png'), service: 's', prompt: 'p', dirs: [dir], wait: 0.2, every: 20 });
  assert.equal(res.ok, false);
  assert.equal(fs.existsSync(mine), true);
  assert.match(res.text, /no image arrived/);
  assert.match(res.text, /asks where to save/);
  assert.equal(fs.existsSync(path.join(dest, 'generated.jsonl')), false);
});

test('a file of the other kind is left alone', async () => {
  const dir = room(), dest = room();
  fs.writeFileSync(path.join(dir, 'clip.mp4'), 'video');
  const res = await take({ kind: 'image', since: Date.now() - 1000, to: path.join(dest, 'shot.png'), service: 's', prompt: 'p', dirs: [dir], wait: 0.2, every: 20 });
  assert.equal(res.ok, false);
  assert.equal(fs.existsSync(path.join(dir, 'clip.mp4')), true);
});

test('an unfinished download is named, and the advice says the browser is waiting', async () => {
  const dir = room(), dest = room();
  fs.writeFileSync(path.join(dir, 'clip.mp4.crdownload'), 'half');
  const res = await take({ kind: 'video', since: Date.now() - 1000, to: path.join(dest, 'a.mp4'), service: 's', prompt: 'p', dirs: [dir], wait: 0.2, every: 20 });
  assert.equal(res.ok, false);
  assert.match(res.text, /did not finish/);
  assert.match(res.text, /clip\.mp4\.crdownload/);
});

test('a file still growing is not taken until its size holds', async () => {
  const dir = room(), dest = room();
  const file = path.join(dir, 'clip.mp4');
  fs.writeFileSync(file, 'a');
  const grow = setInterval(() => fs.appendFileSync(file, 'a'), 15);
  setTimeout(() => clearInterval(grow), 200);
  const res = await take({ kind: 'video', since: Date.now() - 1000, to: path.join(dest, 'a.mp4'), service: 's', prompt: 'p', dirs: [dir], wait: 5, every: 60 });
  clearInterval(grow);
  assert.equal(res.ok, true);
  assert.ok(fs.statSync(res.path).size >= 5, 'taken before it stopped growing');
});

test('an existing destination is not overwritten', async () => {
  const dir = room(), dest = room();
  fs.writeFileSync(path.join(dir, 'new.png'), 'new');
  fs.writeFileSync(path.join(dest, 'shot.png'), 'kept');
  const res = await take({ kind: 'image', since: Date.now() - 1000, to: path.join(dest, 'shot.png'), service: 's', prompt: 'p', dirs: [dir], wait: 5, every: 20 });
  assert.equal(res.ok, false);
  assert.equal(fs.readFileSync(path.join(dest, 'shot.png'), 'utf8'), 'kept');
  assert.equal(fs.existsSync(path.join(dir, 'new.png')), true);
});

test('with two new files the newest is taken and the other is reported', async () => {
  const dir = room(), dest = room();
  const since = Date.now() - 50;
  fs.writeFileSync(path.join(dir, 'first.png'), 'one');
  await pause(60);
  fs.writeFileSync(path.join(dir, 'second.png'), 'two');
  const res = await take({ kind: 'image', since, to: path.join(dest, 'shot.png'), service: 's', prompt: 'p', dirs: [dir], wait: 5, every: 20 });
  assert.equal(fs.readFileSync(res.path, 'utf8'), 'two');
  assert.deepEqual(res.others, [path.join(dir, 'first.png')]);
});

test('folders: --from first, then the variable, then the home folders, only those that exist', () => {
  const home = room(), from = room(), env = room();
  fs.mkdirSync(path.join(home, 'Downloads'));
  assert.deepEqual(folders([from], { ATLAS_DOWNLOADS: env }, home), [from, env, path.join(home, 'Downloads')]);
  assert.deepEqual(look([path.join(home, 'nowhere')], 'image', 0), { done: [], pending: [] });
  assert.match(advice('video', [], 90, []), /no folder found/);
});

test('the command line: mark, take, and exit 3 with the advice when nothing arrives', () => {
  const dir = room(), dest = room();
  const mark = spawnSync(process.execPath, [TOOL, 'mark'], { encoding: 'utf8' });
  assert.match(mark.stdout.trim(), /^\d{13}$/);
  const none = spawnSync(process.execPath, [TOOL, 'take', '--since', mark.stdout.trim(), '--kind', 'video', '--to', path.join(dest, 'a.mp4'), '--service', 's', '--prompt', 'p', '--from', dir, '--wait', '1'], { encoding: 'utf8', env: { ...process.env, ATLAS_DOWNLOADS: dir, USERPROFILE: dir, HOME: dir } });
  assert.equal(none.status, 3);
  assert.match(none.stderr, /Nothing was moved/);
  fs.writeFileSync(path.join(dir, 'clip.mp4'), 'video');
  const got = spawnSync(process.execPath, [TOOL, 'take', '--since', mark.stdout.trim(), '--kind', 'video', '--to', path.join(dest, 'a.mp4'), '--service', 's', '--prompt', 'p', '--from', dir, '--wait', '5'], { encoding: 'utf8', env: { ...process.env, ATLAS_DOWNLOADS: dir, USERPROFILE: dir, HOME: dir } });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.stdout.trim(), path.join(dest, 'a.mp4'));
  const bad = spawnSync(process.execPath, [TOOL, 'take', '--kind', 'sound'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
