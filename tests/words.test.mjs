// `words` is tested on made-up Whisper output and made-up audio: no model and no download.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFps, frameAt, frameAfter, timecode, srtTime, wordsFromWhisper, envelope, silences, refine, voiced, withFrames, pauses, sentences, captions, srt, find, wrap } from '../tools/words/src/words.mjs';

const tok = (text, from, to, extra = {}) => ({ text, offsets: { from, to }, p: 0.9, t_dtw: -1, ...extra });
const whisper = (tokens) => ({ result: { language: 'it' }, transcription: [{ tokens }] });

test('frame rates, frames and timecodes', () => {
  assert.equal(parseFps('30000/1001').toFixed(3), '29.970');
  assert.equal(parseFps('25'), 25);
  assert.equal(parseFps('0/0'), null);
  assert.equal(frameAt(1, 25), 25);
  assert.equal(frameAt(1.039, 25), 25);
  assert.equal(frameAfter(1.001, 25), 26);
  assert.equal(frameAfter(1, 25), 25);
  assert.equal(timecode(62.5, 25), '00:01:02:12');
  assert.equal(srtTime(3723.4567), '01:02:03,457');
});

test('tokens become words: spaces start a word, punctuation and pieces join it, specials go', () => {
  const words = wordsFromWhisper(whisper([
    tok('[_BEG_]', 0, 0), tok(' Ciao', 100, 400), tok(',', 400, 410), tok(' l', 600, 650), tok("'", 650, 660),
    tok('uomo', 660, 900), tok(' va', 1000, 1200), tok('.', 1200, 1210), tok('[_TT_60]', 1210, 1210),
  ]));
  assert.deepEqual(words.map((w) => w.text), ['Ciao,', "l'uomo", 'va.']);
  assert.deepEqual(words.map((w) => [w.start, w.end]), [[0.1, 0.4], [0.6, 0.9], [1, 1.2]]);
});

test('with DTW a word ends at its last piece and starts where the word before ended, capped', () => {
  const words = wordsFromWhisper(whisper([
    tok(' cal', 1480, 1690, { t_dtw: 188 }), tok('da', 1690, 1830, { t_dtw: 200 }), tok('ia', 1830, 1970, { t_dtw: 214 }),
    tok(' è', 1970, 2040, { t_dtw: 222 }), tok(' pronta', 2040, 9000, { t_dtw: 232 }),
  ]));
  assert.deepEqual(words.map((w) => [w.text, w.start, w.end]), [['caldaia', 0.64, 2.14], ['è', 2.14, 2.22], ['pronta', 2.22, 2.32]]);
  const zero = wordsFromWhisper({ transcription: [{ offsets: { from: 7000, to: 7000 }, tokens: [tok(' Grazie', 7000, 7000, { t_dtw: 800 })] }] });
  assert.equal(zero[0].zero, true);
});

test('a word with no voice under it is suspect and stays out of the captions', () => {
  const q = [{ start: 10, end: 12 }];
  const w = withFrames(voiced([{ text: 'Grazie.', start: 10.2, end: 11.5, p: 0.5 }, { text: 'Ciao.', start: 12, end: 12.5, p: 1 }], q), 25);
  assert.deepEqual(w.map((x) => [x.voiced, !!x.suspect]), [[0, true], [1, false]]);
  assert.deepEqual(captions(w).map((c) => c.text), ['Ciao.']);
});

test('word times never go backwards and a word is never empty', () => {
  const words = wordsFromWhisper(whisper([tok(' a', 500, 500), tok(' b', 300, 300)]));
  assert.ok(words[1].start >= words[0].start);
  assert.ok(words.every((w) => w.end > w.start));
});

// 16 kHz: 0.5 s quiet, 1 s tone, 0.4 s quiet, 1 s tone, 0.5 s quiet.
function audio() {
  const rate = 16000, parts = [[0.5, 0], [1, 8000], [0.4, 0], [1, 8000], [0.5, 0]];
  const out = new Int16Array(parts.reduce((n, [s]) => n + s * rate, 0));
  let i = 0;
  for (const [s, a] of parts) for (let k = 0; k < s * rate; k += 1, i += 1) out[i] = Math.round(a * Math.sin(k / 3) + (k % 7) - 3);
  return out;
}

test('silences are found where the audio is quiet, at the measured edges', () => {
  const q = silences(envelope(audio(), 16000));
  assert.equal(q.length, 3);
  assert.ok(Math.abs(q[1].start - 1.5) <= 0.01 && Math.abs(q[1].end - 1.9) <= 0.01, JSON.stringify(q[1]));
});

test('word edges move onto the measured silences; edges far from any silence stay', () => {
  const q = silences(envelope(audio(), 16000));
  // Whisper's guess: late start, early end, overlapping the true pause.
  const words = refine([{ text: 'uno', start: 0.62, end: 1.38, p: 1 }, { text: 'due', start: 1.82, end: 2.75, p: 1 }], q);
  assert.ok(Math.abs(words[0].start - 0.5) <= 0.01 && Math.abs(words[0].end - 1.5) <= 0.01, JSON.stringify(words[0]));
  assert.ok(Math.abs(words[1].start - 1.9) <= 0.01 && Math.abs(words[1].end - 2.9) <= 0.01, JSON.stringify(words[1]));
  assert.equal(words[0].edges, 'se');
  const far = refine([{ text: 'x', start: 0.9, end: 1.1, p: 1 }], q);
  assert.deepEqual([far[0].start, far[0].end, far[0].edges], [0.9, 1.1, '']);
});

const sample = () => withFrames([
  { text: 'Oggi', start: 0.5, end: 0.8, p: 0.9 }, { text: 'parliamo', start: 0.85, end: 1.4, p: 0.9 },
  { text: 'di', start: 1.45, end: 1.5, p: 0.9 }, { text: 'montaggio.', start: 1.55, end: 2.2, p: 0.9 },
  { text: 'Il', start: 3.4, end: 3.5, p: 0.3 }, { text: 'taglio', start: 3.55, end: 4, p: 0.9 },
  { text: 'conta.', start: 4.05, end: 4.6, p: 0.9 },
], 25);

test('frames, pauses and sentences', () => {
  const w = sample();
  assert.deepEqual([w[0].inFrame, w[0].outFrame], [12, 20]);
  const p = pauses(w, 25);
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].after, p[0].inFrame, p[0].outFrame], [3, 55, 85]);
  assert.deepEqual(sentences(w).map((s) => [s.from, s.to]), [[0, 3], [4, 6]]);
});

test('a phrase is found regardless of case, accents and punctuation, with cut points in the pauses', () => {
  const w = sample();
  const [h] = find(w, 'il TAGLIO', 25);
  assert.deepEqual([h.from, h.to, h.inFrame, h.outFrame], [4, 5, 85, 100]);
  assert.ok(h.cutIn > 2.2 && h.cutIn < 3.4, 'cut in sits in the pause before');
  assert.ok(h.cutOut > 4 && h.cutOut < 4.05, 'cut out sits between the words');
  assert.equal(find(w, 'montaggio', 25).length, 1);
  assert.equal(find(w, 'assente', 25).length, 0);
});

test('captions break at sentences and pauses, last long enough, never touch', () => {
  const cues = captions(sample());
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Oggi parliamo di montaggio.');
  assert.ok(cues[0].end < cues[1].start);
  assert.ok(cues.every((c) => c.end - c.start >= 1.0));
  assert.match(srt(cues), /^1\n00:00:00,500 --> 00:00:02,200\nOggi parliamo di montaggio\.\n/);
  assert.equal(wrap('una riga molto lunga da spezzare', 16), 'una riga molto\nlunga da spezzare');
});
