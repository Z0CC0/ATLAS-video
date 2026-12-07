// `words`: what is said in a video or a recording, word by word, each word with its time and its
// frames, so an edit can cut on a word. Runs on this machine: ffmpeg takes the audio out,
// whisper.cpp writes the words, the silences measured in the audio fix the edges.
//   node cli.mjs where                         prints whisper-cli and the model; exit 1 when missing
//   node cli.mjs about                         what `install` downloads: files, sizes, addresses
//   node cli.mjs install [--model NAME]        downloads them (only after a yes), checks SHA-256
//   node cli.mjs run <media> [--lang it|auto] [--track N] [--fps N] [--out DIR] [--model NAME] [--prompt TEXT]
//   node cli.mjs find <words.json> "<phrase>"  where the phrase is said: times, frames, safe cut points
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { get as httpsGet } from 'node:https';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseFps, wordsFromWhisper, envelope, silences, refine, voiced, withFrames, pauses, sentences, captions, srt, find, transcriptText, timecode } from './words.mjs';

const BUILD = 'b5907';
const ENGINE = {
  name: 'whisper-blas-bin-x64.zip', mb: 20,
  url: `https://github.com/ggml-org/whisper.cpp/releases/download/${BUILD}/whisper-blas-bin-x64.zip`,
  sha256: '98a4691eb23a3a2afe91b0773bea5b2b4bcd5e7432a49e588724e84268711f11',
};
const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
// dtw: the alignment heads whisper.cpp knows for that model, for word times better than the tokens'.
// turbo-q8: the default, near the full turbo in Italian and English at half the size, quick on a CPU.
// best: the full large-v3 decoder, a little more accurate, about four times slower on a CPU.
const MODELS = {
  'turbo-q8': { file: 'ggml-large-v3-turbo-q8_0.bin', mb: 833, dtw: 'large.v3.turbo', sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1' },
  best: { file: 'ggml-large-v3-q5_0.bin', mb: 1031, dtw: 'large.v3', sha256: 'd75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1' },
  'turbo-q5': { file: 'ggml-large-v3-turbo-q5_0.bin', mb: 547, dtw: 'large.v3.turbo', sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
  turbo: { file: 'ggml-large-v3-turbo.bin', mb: 1549, dtw: 'large.v3.turbo', sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69' },
  small: { file: 'ggml-small-q8_0.bin', mb: 252, dtw: 'small', sha256: '49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f' },
};
const DEFAULT_MODEL = 'turbo-q8';
const HOME = join(homedir(), '.atlas', 'whisper');
const EXE = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';

const say = (...a) => console.error(...a);
const flag = (args, name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };

const answers = (file) => {
  const r = spawnSync(file, ['-h'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  return /usage:.*whisper/i.test(`${r.stdout}${r.stderr}`);
};

const search = (dir, name, depth = 3) => {
  if (!existsSync(dir) || depth < 0) return null;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name) return p;
    if (e.isDirectory()) { const f = search(p, name, depth - 1); if (f) return f; }
  }
  return null;
};

/** whisper-cli: WHISPER_CLI, then the PATH, then ~/.atlas/whisper/. */
const findEngine = () => {
  const named = process.env.WHISPER_CLI;
  if (named && existsSync(named) && answers(named)) return named;
  const onPath = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['whisper-cli'], { encoding: 'utf8', windowsHide: true });
  const first = (onPath.stdout || '').split(/\r?\n/).find((l) => l.trim());
  if (onPath.status === 0 && first && answers(first.trim())) return first.trim();
  const local = search(join(HOME, BUILD), EXE.toLowerCase());
  return local && answers(local) ? local : null;
};

/** The model: WHISPER_MODEL (a path), else the named one in ~/.atlas/whisper/models/, else any there. */
const findModel = (name) => {
  if (process.env.WHISPER_MODEL && existsSync(process.env.WHISPER_MODEL)) {
    const file = process.env.WHISPER_MODEL;
    const known = Object.values(MODELS).find((m) => m.file === basename(file));
    return { file, dtw: known ? known.dtw : null };
  }
  const order = name ? [name] : [DEFAULT_MODEL, 'best', 'turbo', 'turbo-q5', 'small'];
  for (const n of order) {
    const m = MODELS[n];
    const file = m && join(HOME, 'models', m.file);
    if (file && existsSync(file)) return { file, dtw: m.dtw, name: n };
  }
  return null;
};

const download = (address, to, sha256, hops = 6) => new Promise((done, fail) => {
  httpsGet(address, { headers: { 'user-agent': 'atlas-words' } }, (res) => {
    const code = res.statusCode || 0;
    if (code >= 300 && code < 400 && res.headers.location) {
      res.resume();
      if (hops <= 0) return fail(new Error('too many redirects'));
      return download(new URL(res.headers.location, address).href, to, sha256, hops - 1).then(done, fail);
    }
    if (code !== 200) { res.resume(); return fail(new Error(`HTTP ${code}`)); }
    const total = Number(res.headers['content-length']) || 0;
    const hash = createHash('sha256');
    let got = 0, shown = -1;
    const meter = new Transform({
      transform(chunk, _e, next) {
        hash.update(chunk); got += chunk.length;
        const tenth = total ? Math.floor((got / total) * 10) : -1;
        if (tenth > shown) { shown = tenth; say(`  ${tenth * 10}%`); }
        next(null, chunk);
      },
    });
    const part = `${to}.part`;
    pipeline(res, meter, createWriteStream(part)).then(() => {
      const sum = hash.digest('hex');
      if (sum !== sha256) { rmSync(part, { force: true }); return fail(new Error(`not the expected file (SHA-256 ${sum}); removed`)); }
      rmSync(to, { force: true });
      renameSync(part, to);
      done(to);
    }, (e) => { rmSync(part, { force: true }); fail(e); });
  }).on('error', fail);
});

const install = async (modelName) => {
  const m = MODELS[modelName];
  if (!m) { say(`unknown model ${modelName}; known: ${Object.keys(MODELS).join(', ')}`); return 2; }
  if (!findEngine()) {
    if (process.platform !== 'win32' || process.arch !== 'x64') {
      say(`the engine this tool downloads is for Windows x64; on ${process.platform} build whisper.cpp and put whisper-cli on the PATH or in WHISPER_CLI`);
      return 2;
    }
    const dir = join(HOME, BUILD);
    mkdirSync(dir, { recursive: true });
    const zip = join(HOME, ENGINE.name);
    say(`downloading ${ENGINE.url}`);
    try { await download(ENGINE.url, zip, ENGINE.sha256); } catch (e) { say(`download failed: ${e.message}`); return 1; }
    const winTar = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
    const un = spawnSync(existsSync(winTar) ? winTar : 'tar', ['-xf', zip, '-C', dir], { encoding: 'utf8', windowsHide: true });
    rmSync(zip, { force: true });
    if (un.status !== 0) { say(`unpacking failed: ${(un.stderr || '').trim()}`); return 1; }
    if (!findEngine()) { say(`unpacked into ${dir}, but ${EXE} does not answer`); return 1; }
  }
  const target = join(HOME, 'models', m.file);
  if (!existsSync(target)) {
    mkdirSync(dirname(target), { recursive: true });
    say(`downloading ${HF}/${m.file}`);
    try { await download(`${HF}/${m.file}`, target, m.sha256); } catch (e) { say(`download failed: ${e.message}`); return 1; }
  }
  console.log(`${findEngine()}\n${target}`);
  return 0;
};

const probe = (media) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=index,codec_type,codec_name,avg_frame_rate,r_frame_rate:format=duration', '-of', 'json', media], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`ffprobe could not read ${media}: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout);
};

/** The 16-bit samples of a mono WAV written by ffmpeg (data chunk found, not assumed at 44). */
const readWav = (file) => {
  const b = readFileSync(file);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'data') {
      const n = Math.floor(Math.min(size, b.length - o - 8) / 2);
      return new Int16Array(b.buffer.slice(b.byteOffset + o + 8, b.byteOffset + o + 8 + n * 2));
    }
    o += 8 + size + (size % 2);
  }
  throw new Error(`no audio data in ${file}`);
};

const run = (args) => {
  const media = args[0] && resolve(args[0]);
  if (!media || !existsSync(media)) { say('usage: node cli.mjs run <media> [--lang it|auto] [--track N] [--fps N] [--out DIR] [--model NAME] [--prompt TEXT]'); return 2; }
  const engine = findEngine();
  const model = findModel(flag(args, '--model'));
  if (!engine || !model) { say(`missing: ${[!engine && 'whisper-cli', !model && 'a model'].filter(Boolean).join(' and ')}. \`node cli.mjs about\` says what \`install\` downloads.`); return 3; }
  const info = probe(media);
  const video = info.streams.find((s) => s.codec_type === 'video' && s.avg_frame_rate !== '0/0');
  const audios = info.streams.filter((s) => s.codec_type === 'audio');
  if (!audios.length) { say(`${media} has no audio stream`); return 1; }
  const fps = parseFps(flag(args, '--fps')) || (video && (parseFps(video.avg_frame_rate) || parseFps(video.r_frame_rate))) || 25;
  const track = Number(flag(args, '--track', 0));
  const lang = flag(args, '--lang', 'auto');
  const out = resolve(flag(args, '--out', join(dirname(media), `${basename(media, extname(media))}.words`)));
  mkdirSync(out, { recursive: true });

  const wav = join(out, 'audio-16k.wav');
  say(`audio: track ${track} of ${audios.length} → ${wav}`);
  const ff = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', media, '-map', `0:a:${track}`, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
  if (ff.status !== 0) { say(`ffmpeg failed: ${(ff.stderr || '').trim()}`); return 1; }

  const base = join(out, 'whisper');
  const wargs = ['-m', model.file, '-f', wav, '-l', lang, '-ojf', '-of', base, '-t', String(Math.max(1, Math.min(16, cpus().length))), '-np'];
  // DTW alignment gives the word times; it does not run with flash attention.
  if (model.dtw) wargs.push('-dtw', model.dtw, '-nfa');
  const prompt = flag(args, '--prompt');
  if (prompt) wargs.push('--prompt', prompt);
  say(`whisper: ${basename(model.file)}${model.dtw ? ' + DTW' : ''}, language ${lang}`);
  const t0 = Date.now();
  const w = spawnSync(engine, wargs, { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
  if (w.status !== 0 || !existsSync(`${base}.json`)) { say(`whisper failed (${w.status}): ${(w.stderr || '').trim().split('\n').slice(-5).join('\n')}`); return 1; }
  const secs = ((Date.now() - t0) / 1000).toFixed(0);

  const json = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
  const raw = wordsFromWhisper(json);
  const quiet = silences(envelope(readWav(wav), 16000));
  const words = withFrames(voiced(refine(raw, quiet), quiet), fps);
  const duration = Number(info.format.duration) || null;
  const language = json.result?.language || lang;
  const doc = {
    media, fps, duration, language, model: basename(model.file), aligned: model.dtw ? 'dtw+silence' : 'tokens+silence',
    note: 'times in seconds of the source; inFrame is the frame on screen when the word starts, outFrame the first frame after it ends',
    words, pauses: pauses(words, fps), silences: quiet, sentences: sentences(words),
  };
  writeFileSync(join(out, 'words.json'), JSON.stringify(doc, null, 1));
  writeFileSync(join(out, 'transcript.md'), transcriptText(words, fps, { title: basename(media), language }));
  writeFileSync(join(out, 'captions.srt'), srt(captions(words)));
  rmSync(wav, { force: true });

  const sure = words.filter((x) => x.measured).length;
  const low = words.filter((x) => x.p < 0.4).length;
  const suspect = words.filter((x) => x.suspect).length;
  console.log([
    `made     ${join(out, 'words.json')} · transcript.md · captions.srt`,
    `words    ${words.length} in ${doc.sentences.length} sentences · language ${language} · ${fps.toFixed(3).replace(/\.?0+$/, '')} fps · whisper ${secs}s`,
    `edges    ${sure} words with at least one edge measured on a silence · ${doc.pauses.length} pauses ≥ 0.3 s to cut in`,
    `unsure   ${low} words heard with probability < 0.4${low ? ' (check them in transcript.md)' : ''}`,
    `suspect  ${suspect} words with no voice under them, likely invented by Whisper; left out of the captions`,
  ].join('\n'));
  return 0;
};

const findVerb = (args) => {
  const [file, ...rest] = args;
  const phrase = rest.join(' ');
  if (!file || !existsSync(file) || !phrase) { say('usage: node cli.mjs find <words.json> "<phrase>"'); return 2; }
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const hits = find(doc.words, phrase, doc.fps);
  if (!hits.length) { say(`"${phrase}" is not in ${file}`); return 1; }
  for (const h of hits) {
    console.log(`${timecode(h.start, doc.fps)}  words ${h.from}–${h.to}  frames ${h.inFrame}–${h.outFrame}  cut ${h.cutIn}s→${h.cutOut}s (frames ${h.cutInFrame}–${h.cutOutFrame})  "${h.text}"`);
  }
  return 0;
};

const [verb, ...args] = process.argv.slice(2);
let code = 0;
if (verb === 'where') {
  const e = findEngine(), m = findModel(flag(args, '--model'));
  if (e) console.log(e); else say('whisper-cli is not on this machine');
  if (m) console.log(m.file); else say('no Whisper model on this machine');
  code = e && m ? 0 : 1;
} else if (verb === 'about') {
  const m = MODELS[flag(args, '--model', DEFAULT_MODEL)] || MODELS[DEFAULT_MODEL];
  console.log(`engine  whisper.cpp ${BUILD}, Windows x64, about ${ENGINE.mb} MB, from ${ENGINE.url}, into ${join(HOME, BUILD)}`);
  console.log(`model   ${m.file}, about ${m.mb} MB, from ${HF}/${m.file}, into ${join(HOME, 'models')}`);
  console.log(`other models (--model): ${Object.entries(MODELS).map(([k, v]) => `${k} ${v.mb} MB`).join(', ')}`);
} else if (verb === 'install') {
  code = await install(flag(args, '--model', DEFAULT_MODEL));
} else if (verb === 'run') {
  code = run(args);
} else if (verb === 'find') {
  code = findVerb(args);
} else {
  say('usage: node cli.mjs where | about | install [--model NAME] | run <media> [options] | find <words.json> "<phrase>"');
  code = 2;
}
process.exit(code);
