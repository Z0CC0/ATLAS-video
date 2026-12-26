#!/usr/bin/env node
// Picks up a picture or a clip a generation page has just made the browser download, moves it
// into the project and writes down where it came from. No dependency.
//
//   node gen-collect.mjs mark                       prints the moment to count from; take it right
//                                                   before pressing the page's download control
//   node gen-collect.mjs take --since MARK --kind image|video --to media/shot.png
//                             --service NAME --prompt "the words that were sent"
//                             [--from DIR ...] [--wait 90]
//   node gen-collect.mjs where                      the folders it looks in
//
// It looks in the folders a browser saves to: `--from` when given (repeatable), the environment
// variable ATLAS_DOWNLOADS, then Downloads and Desktop in the home folder. Only a file of the asked
// kind, created after MARK and no longer growing, is taken: a file that was there before is never
// touched, not even one the person saved again in the meantime. The
// destination keeps the extension the service chose, so `--to shot.png` may come back as shot.jpg.
// Each file taken adds one line to `generated.jsonl` beside it: when, which service, the words
// sent, the name the browser gave it. A generated picture is said to be one wherever it is shown,
// and that ledger is what makes it possible.
//
// Exit 0: the path, on one line. Exit 3: nothing arrived, with what to check. Exit 2: wrong call.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KINDS = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif'],
  video: ['.mp4', '.webm', '.mov', '.m4v'],
};
// What a browser calls a download it has not finished, or is still asking about.
const PARTIAL = ['.crdownload', '.part', '.partial', '.download', '.tmp', '.opdownload'];

const argv = process.argv.slice(2);
const verb = argv[0];
const all = (name) => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] !== undefined ? [argv[i + 1]] : []));
const one = (name, fallback) => all(name).pop() ?? fallback;
const fail = (text, code) => { console.error(text); process.exit(code); };

export const folders = (from = [], env = process.env, home = homedir()) => [...new Set([
  ...from, env.ATLAS_DOWNLOADS, join(home, 'Downloads'), join(home, 'Desktop'),
].filter(Boolean).map((d) => resolve(d)))].filter((d) => existsSync(d));

// When a file was made: its creation time, and where the file system keeps none, its last change.
const born = (s) => (s.birthtimeMs > 0 ? s.birthtimeMs : s.mtimeMs);

/** Files in `dirs` created at or after `since` (ms): the finished ones of `kind`, and the unfinished. */
export const look = (dirs, kind, since) => {
  const done = [], pending = [];
  for (const dir of dirs) {
    let names; try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const ext = extname(name).toLowerCase();
      const partial = PARTIAL.includes(ext);
      if (!partial && !KINDS[kind].includes(ext)) continue;
      let s; try { s = statSync(join(dir, name)); } catch { continue; }
      if (!s.isFile() || born(s) < since) continue;
      (partial ? pending : done).push({ path: join(dir, name), bytes: s.size, at: born(s) });
    }
  }
  done.sort((a, b) => b.at - a.at);
  return { done, pending };
};

export const advice = (kind, dirs, seconds, pending) => [
  pending.length
    ? `a download started and did not finish in ${seconds} s (${pending.map((p) => basename(p.path)).join(', ')}): the browser is probably waiting for an answer.`
    : `no ${kind} arrived in ${seconds} s in: ${dirs.join(', ') || '(no folder found)'}.`,
  'Ask the person to check, in the browser that was driven:',
  '  1. its download bar or list: a file may be waiting for "Keep" or for a place to be chosen;',
  '  2. the setting that asks where to save each file: it has to be off for this to run unattended;',
  '  3. the site\'s permission for automatic downloads, when the browser shows a blocked-download icon;',
  '  4. the folder it saves to: pass it with --from when it is none of the above.',
  'Nothing was moved. Do not press the download control again until one of these is answered.',
].join('\n');

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const move = (src, dest) => { try { renameSync(src, dest); } catch { copyFileSync(src, dest); unlinkSync(src); } };

/** Waits for one finished file of `kind` newer than `since`, moves it to `to`, writes the ledger line. */
export const take = async ({ kind, since, to, service, prompt, dirs, wait = 90, every = 1000 }) => {
  const until = Date.now() + wait * 1000;
  let seen = null, pending = [];
  for (;;) {
    const found = look(dirs, kind, since);
    pending = found.pending;
    const first = found.done[0];
    // Taken only once its size has stopped changing between two looks.
    if (first && seen && seen.path === first.path && seen.bytes === first.bytes && first.bytes > 0) break;
    seen = first || null;
    if (Date.now() >= until) return { ok: false, text: advice(kind, dirs, wait, pending) };
    await sleep(every);
  }
  const ext = extname(seen.path).toLowerCase();
  const wanted = resolve(to);
  const dest = extname(wanted).toLowerCase() === ext ? wanted : wanted.slice(0, wanted.length - extname(wanted).length) + ext;
  if (existsSync(dest)) return { ok: false, text: `${dest} exists already: nothing was moved; the download is still at ${seen.path}` };
  mkdirSync(dirname(dest), { recursive: true });
  move(seen.path, dest);
  const line = { at: new Date().toISOString(), kind, service, prompt, file: basename(dest), bytes: seen.bytes, downloadedAs: basename(seen.path) };
  appendFileSync(join(dirname(dest), 'generated.jsonl'), JSON.stringify(line) + '\n');
  return { ok: true, path: dest, others: look(dirs, kind, since).done.map((f) => f.path) };
};

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  if (verb === 'mark') console.log(Date.now());
  else if (verb === 'where') console.log(folders(all('from')).join('\n') || 'no download folder found: pass --from DIR');
  else if (verb === 'take') {
    const kind = one('kind'), since = Number(one('since')), to = one('to');
    if (!KINDS[kind] || !Number.isFinite(since) || !to || !one('service') || one('prompt') === undefined) {
      fail('usage: node gen-collect.mjs take --since MARK --kind image|video --to FILE --service NAME --prompt "..." [--from DIR] [--wait 90]', 2);
    }
    const res = await take({ kind, since, to, service: one('service'), prompt: one('prompt'), dirs: folders(all('from')), wait: Number(one('wait', '90')) });
    if (!res.ok) fail(res.text, 3);
    console.log(res.path);
    if (res.others.length) console.error(`also downloaded since the mark, left where they are: ${res.others.join(', ')}`);
  } else fail('usage: node gen-collect.mjs mark | take ... | where   (see the top of this file)', 2);
}
