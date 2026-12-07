// The pure part of `words`: from Whisper's JSON and the samples of the audio to words with a time
// and a frame each, the silences between them, captions and a phrase search. No I/O here, so every
// function is tested on made-up input.

/** "30000/1001" or "25" → frames a second. */
export function parseFps(text) {
  const [a, b] = String(text || '').split('/').map(Number);
  const fps = b ? a / b : a;
  return Number.isFinite(fps) && fps > 0 ? fps : null;
}

/** The frame that is on screen at time t (seconds). */
export const frameAt = (t, fps) => Math.floor(t * fps + 1e-6);
/** The first frame that starts at or after time t: an out-point that keeps all of what ends at t. */
export const frameAfter = (t, fps) => Math.ceil(t * fps - 1e-6);

/** 12.5 s at 25 fps → "00:00:12:12" (non-drop timecode, frames last). */
export function timecode(t, fps) {
  const n = Math.round(fps);
  const f = frameAt(t, fps);
  const s = Math.floor(f / n);
  const p = (x, w = 2) => String(x).padStart(w, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % n)}`;
}

/** 62.345 → "00:01:02,345" for SRT. */
export function srtTime(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (x, w = 2) => String(x).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

const SPECIAL = /^\s*(\[_[A-Z]+_?\d*\]|<\|.*\|>)\s*$/;
const PUNCT_ONLY = /^[\s.,;:!?…"'«»“”‘’()\[\]¿¡\-–—]+$/u;

/**
 * Whisper.cpp's `--output-json-full` → [{ text, start, end, p }], seconds.
 * A token that begins with a space begins a word; punctuation and pieces without a space join
 * the word before.
 * Times, with a DTW run: `t_dtw` (centiseconds) is where a token ENDS (whisper.cpp counts the
 * alignment from the token before it), so a word ends at its last piece's `t_dtw` and begins where
 * the word before ended, no earlier than `maxWordS` before its end; the silences measured later
 * push that start forward. A `t_dtw_start`, when a build writes it, is the start itself.
 * Without DTW: the token offsets. A word from a segment of zero length is marked `zero`: Whisper
 * writes those over noise or silence ("Grazie.", "Thanks for watching").
 */
export function wordsFromWhisper(json, { maxWordS = 1.5 } = {}) {
  const out = [];
  let dtw = false;
  const cs = (v) => (Number.isFinite(v) && v >= 0 ? v / 100 : null);
  for (const seg of json.transcription || []) {
    const zero = seg.offsets && seg.offsets.from === seg.offsets.to;
    for (const tok of seg.tokens || []) {
      const text = tok.text ?? '';
      if (!text || SPECIAL.test(text)) continue;
      const punct = PUNCT_ONLY.test(text);
      const from = tok.offsets ? tok.offsets.from / 1000 : null;
      const to = tok.offsets ? tok.offsets.to / 1000 : null;
      const endAt = cs(tok.t_dtw), startAt = cs(tok.t_dtw_start);
      if (endAt !== null) dtw = true;
      const p = Number.isFinite(tok.p) ? tok.p : 1;
      const last = out[out.length - 1];
      if (last && (!/^\s/.test(text) || punct)) {
        last.text += punct ? text.trim() : text.replace(/^\s+/, ' ');
        if (!punct) {
          if (to !== null) last.to = Math.max(last.to, to);
          if (endAt !== null) last.endAt = Math.max(last.endAt ?? 0, endAt);
          last.ps.push(p);
        }
      } else if (!punct) {
        out.push({ text: text.trim(), startAt, endAt, from: from ?? 0, to: to ?? from ?? 0, ps: [p], zero });
      }
    }
  }
  let prevEnd = 0;
  const words = out.map((w) => {
    let start, end;
    if (dtw && w.endAt !== null) {
      end = w.endAt;
      start = w.startAt ?? Math.max(prevEnd, end - maxWordS);
    } else { start = w.from; end = w.to; }
    prevEnd = Math.max(prevEnd, end);
    return { text: w.text, start, end, p: Math.min(...w.ps), zero: w.zero };
  });
  // Times only go forward, words do not overlap, and a word lasts at least 10 ms.
  let floor = 0;
  return words.map((w) => {
    const start = Math.max(w.start, floor);
    const end = Math.max(w.end, start + 0.01);
    floor = end;
    const r = { text: w.text, start: round(start), end: round(end), p: round(w.p, 3) };
    if (w.zero) r.zero = true;
    return r;
  });
}

/** Share of a word's span that is above the silence threshold: under ~0.25, nobody is speaking. */
export function voiced(words, quiet) {
  return words.map((w) => {
    const len = w.end - w.start;
    let silent = 0;
    for (const s of quiet) silent += Math.max(0, Math.min(s.end, w.end) - Math.max(s.start, w.start));
    return { ...w, voiced: len > 0 ? round(1 - silent / len, 2) : 0 };
  });
}

const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Mono 16-bit samples → level in dBFS every `hopMs`. */
export function envelope(samples, rate, hopMs = 10) {
  const hop = Math.max(1, Math.round((rate * hopMs) / 1000));
  const out = [];
  for (let i = 0; i < samples.length; i += hop) {
    let sum = 0;
    const n = Math.min(hop, samples.length - i);
    for (let j = 0; j < n; j += 1) { const v = samples[i + j] / 32768; sum += v * v; }
    out.push(10 * Math.log10(sum / n + 1e-12));
  }
  return out;
}

/**
 * Stretches of the envelope below a threshold, at least `minMs` long → [{ start, end }] seconds.
 * The threshold is the quiet floor of this recording (its 10th percentile) plus `aboveDb`,
 * never above `capDb`, so a noisy room and a studio both work.
 */
export function silences(env, { hopMs = 10, minMs = 150, aboveDb = 12, capDb = -30 } = {}) {
  if (!env.length) return [];
  const sorted = [...env].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const limit = Math.min(floor + aboveDb, capDb);
  const out = [];
  let from = -1;
  for (let i = 0; i <= env.length; i += 1) {
    const quiet = i < env.length && env[i] < limit;
    if (quiet && from < 0) from = i;
    if (!quiet && from >= 0) {
      if ((i - from) * hopMs >= minMs) out.push({ start: round((from * hopMs) / 1000), end: round((i * hopMs) / 1000) });
      from = -1;
    }
  }
  return out;
}

/**
 * Whisper's edges are a guess within a tenth of a second or two; the silences are measured.
 * A word edge that falls inside a silence, or near one (`reach`), moves to the silence's border.
 * Each word records which edges were measured, so the report can say how many cut points are sure.
 */
export function refine(words, quiet, { reach = 0.25 } = {}) {
  const res = words.map((w) => ({ ...w, edges: '' }));
  for (let i = 0; i < res.length; i += 1) {
    const w = res[i];
    const prevEnd = i ? res[i - 1].end : 0;
    const nextStart = i + 1 < res.length ? res[i + 1].start : Infinity;
    // Start: the last silence that ends before the word does, after the word before.
    const before = quiet.filter((s) => s.end >= w.start - reach && s.end < w.end - 0.06 && s.start >= prevEnd - reach)
      .sort((a, b) => b.end - a.end)[0];
    if (before) { w.start = Math.max(before.end, prevEnd); w.edges += 's'; }
    // End: the first silence that begins after the word has begun, before the next word.
    const after = quiet.filter((s) => s.start > w.start + 0.06 && s.start <= w.end + reach && s.start < nextStart)
      .sort((a, b) => a.start - b.start)[0];
    if (after) { w.end = Math.min(Math.max(after.start, w.start + 0.01), nextStart); w.edges += 'e'; }
    if (w.end <= w.start) w.end = round(w.start + 0.01);
  }
  return res;
}

/** Adds the frame of each word, and the pauses (gaps between words) a cut can land in. */
export function withFrames(words, fps) {
  return words.map((w, i) => ({
    i, text: w.text, start: w.start, end: w.end,
    inFrame: frameAt(w.start, fps), outFrame: frameAfter(w.end, fps),
    p: w.p, measured: w.edges || '',
    ...(w.voiced !== undefined ? { voiced: w.voiced } : {}),
    ...(w.zero || (w.voiced !== undefined && w.voiced < 0.25) ? { suspect: true } : {}),
  }));
}

export function pauses(words, fps, minS = 0.3) {
  const out = [];
  for (let i = 1; i < words.length; i += 1) {
    const gap = words[i].start - words[i - 1].end;
    if (gap >= minS) out.push({ after: i - 1, start: words[i - 1].end, end: words[i].start, length: round(gap), inFrame: frameAfter(words[i - 1].end, fps), outFrame: frameAt(words[i].start, fps) });
  }
  return out;
}

/** Sentences: words up to a full stop, question or exclamation mark, or a long pause. */
export function sentences(words, { pauseS = 0.8 } = {}) {
  const out = [];
  let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    if (!next || /[.!?…]["»”']?$/.test(w.text) || next.start - w.end >= pauseS) {
      out.push({ from: cur[0].i ?? i - cur.length + 1, to: w.i ?? i, start: cur[0].start, end: w.end, text: cur.map((x) => x.text).join(' '), ...(cur.every((x) => x.suspect) ? { suspect: true } : {}) });
      cur = [];
    }
  });
  return out;
}

/**
 * Captions from the words: up to `lines` lines of `maxChars`, a new cue at a sentence end or a
 * pause, each cue on screen at least `minS`, never touching the next (a gap of `gapS`).
 */
export function captions(words, { maxChars = 42, lines = 2, minS = 1.2, gapS = 0.04, pauseS = 0.5 } = {}) {
  words = words.filter((w) => !w.suspect);
  const cues = [];
  let cur = [];
  const len = (ws) => ws.map((w) => w.text).join(' ').length;
  const flush = () => { if (cur.length) cues.push({ words: cur }); cur = []; };
  words.forEach((w, i) => {
    if (cur.length && (len([...cur, w]) > maxChars * lines || w.start - cur[cur.length - 1].end >= pauseS)) flush();
    cur.push(w);
    if (/[.!?…]["»”']?$/.test(w.text) && cur.length > 1) flush();
    else if (i === words.length - 1) flush();
  });
  return cues.map((c, k) => {
    const start = c.words[0].start;
    const next = cues[k + 1] ? cues[k + 1].words[0].start - gapS : Infinity;
    const end = Math.min(Math.max(c.words[c.words.length - 1].end, start + minS), next);
    return { start: round(start), end: round(Math.max(end, start + 0.04)), text: wrap(c.words.map((w) => w.text).join(' '), maxChars) };
  });
}

/** Breaks a line in two at the space nearest the middle, when it is longer than `max`. */
export function wrap(text, max) {
  if (text.length <= max) return text;
  const mid = text.length / 2;
  let best = -1;
  for (let i = 0; i < text.length; i += 1) if (text[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? text : `${text.slice(0, best)}\n${text.slice(best + 1)}`;
}

export const srt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/'/g, ' ').split(/\s+/).filter(Boolean);

/**
 * Where a phrase is said → [{ from, to, start, end, inFrame, outFrame, cutIn, cutOut }].
 * cutIn and cutOut are the safe edit points: the middle of the silence before and after, so a
 * cut there takes nothing of a word; without a silence, the word's own edge.
 */
export function find(words, phrase, fps) {
  const want = norm(phrase);
  if (!want.length) return [];
  const flat = [];
  words.forEach((w, i) => norm(w.text).forEach((t) => flat.push({ t, i })));
  const hits = [];
  for (let k = 0; k + want.length <= flat.length; k += 1) {
    if (want.every((t, j) => flat[k + j].t === t)) {
      const from = flat[k].i, to = flat[k + want.length - 1].i;
      if (hits.some((h) => h.from === from)) continue;
      const a = words[from], b = words[to];
      const before = from ? (words[from - 1].end + a.start) / 2 : Math.max(0, a.start - 0.1);
      const after = to + 1 < words.length ? (b.end + words[to + 1].start) / 2 : b.end + 0.1;
      hits.push({
        from, to, text: words.slice(from, to + 1).map((w) => w.text).join(' '),
        start: a.start, end: b.end, inFrame: frameAt(a.start, fps), outFrame: frameAfter(b.end, fps),
        cutIn: round(before), cutOut: round(after), cutInFrame: frameAt(before, fps), cutOutFrame: frameAfter(after, fps),
      });
    }
  }
  return hits;
}

/** The readable transcript: one sentence a line, with its timecode and frames. */
export function transcriptText(words, fps, meta = {}) {
  const head = [`# ${meta.title || 'Transcript'}`, '', `${meta.language ? `language ${meta.language} · ` : ''}${fps.toFixed(3).replace(/\.?0+$/, '')} fps · ${words.length} words`, '',
    '| timecode | frames | words | text |', '|---|---|---|---|'];
  const rows = sentences(words).map((s) => `| ${timecode(s.start, fps)} | ${frameAt(s.start, fps)}–${frameAfter(s.end, fps)} | ${s.from}–${s.to} | ${s.suspect ? '(no voice under it?) ' : ''}${s.text.replace(/\|/g, '\\|')} |`);
  return `${head.concat(rows).join('\n')}\n`;
}
