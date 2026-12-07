# What is said, word by word, on the frames

`words` turns the sound of a video or a recording into words, each with its time and its
frames, so an edit is made on what is said instead of on a waveform guessed at. It runs on
this machine: `ffmpeg` takes the audio out, whisper.cpp writes the words, and the silences
measured in the audio fix the edges Whisper only estimates.

```
node "${CLAUDE_PLUGIN_ROOT}/tools/words/src/cli.mjs" where
node "${CLAUDE_PLUGIN_ROOT}/tools/words/src/cli.mjs" about
node "${CLAUDE_PLUGIN_ROOT}/tools/words/src/cli.mjs" install [--model turbo-q8|best|turbo-q5|small]
node "${CLAUDE_PLUGIN_ROOT}/tools/words/src/cli.mjs" run <media> [--lang it|en|auto] [--track N] [--fps N] [--out DIR] [--prompt "names, jargon"]
node "${CLAUDE_PLUGIN_ROOT}/tools/words/src/cli.mjs" find <words.json> "<phrase>"
```

`where` finds `whisper-cli` (the variable `WHISPER_CLI`, the PATH, `~/.atlas/whisper/`) and a
model (`WHISPER_MODEL`, or `~/.atlas/whisper/models/`). Missing: `about` prints the files, sizes
and addresses, said to the person in one line; `install` runs only after a yes. It downloads
the Windows x64 engine; elsewhere, whisper.cpp built by the person and named in `WHISPER_CLI`.

## Which model

`turbo-q8` (833 MB) is the default: Italian and English near the full model, a five-minute
recording in a minute or two on a desktop CPU. `best` (1 GB) is the full large-v3 decoder, a
little more accurate on hard audio, about four times slower. `small` (252 MB) for a quick look
on a weak machine. A language given with `--lang` is faster and surer than `auto`; names,
brands and jargon that recur go in `--prompt`, or they come out misspelt.

## What comes out

In `<media>.words/` beside the file, unless `--out`:

- `words.json`: `fps`, `duration`, `language`, and `words[]`, each `{ i, text, start, end,
  inFrame, outFrame, p, measured }`; `inFrame` is the frame on screen when the word starts,
  `outFrame` the first frame after it ends; `p` the lowest probability of its pieces;
  `measured` is `s`, `e` or `se` for the edges placed on a measured silence. Also `pauses[]`
  (gaps of 0.3 s or more, with their frames), `silences[]` and `sentences[]`.
- `transcript.md`: one sentence a row, with timecode, frames and word numbers. This is what is
  read in the conversation; `words.json` is read by the program of the piece, not pasted.
- `captions.srt`: cues built from the words, two lines of at most 42 characters, broken at
  sentences and pauses, none touching the next.

The times are those of the source file. Each audio stream is a track (`--track 1` for the
second); a phone video often has a second, spatial one that `ffmpeg` cannot read.

## Editing on the words

- **A cut lands in a pause, never inside a word.** `find` gives for a phrase its words, its
  frames, and `cut`: the middle of the silence before and after it, the safe in and out.
  Between two words with no pause, the cut is the measured edge, and a few frames of
  handle (2 to 4 at 25 to 30 fps) keep the consonant that Whisper places late.
- **Remove what is not wanted** (a false start, a repeated sentence, "ehm", a long pause): the
  ranges come from `words.json` by word numbers, the pause shortened to about 0.3 s rather
  than removed, or the speech sounds breathless. A jump cut in a face is covered by a punch-in
  of 10 to 15 percent or a B-roll shot, not left bare.
- **Picture follows speech**: an element appears on the frame of the word that names it
  (`inFrame`), a scene changes at a sentence start; the rules are in `cut.md`.
- **Captions** in the studio: the cues of `captions.srt`, or built from `sentences[]` and the
  words directly with `captions.add`, read with `film describe captions.add` first. Word by
  word reveals use each word's `start`.
- **Not sure**: a word with `p` under 0.4 is said to the person before a cut depends on it;
  `measured` empty on both sides of a cut means the edge is Whisper's guess, so a still or a
  listen at that frame checks it.

## Report

```
heard    clip.mov · 5:08 · it · 812 words, 64 sentences · turbo-q8 + DTW · 74 s
edges    690 words with a measured edge · 41 pauses ≥ 0.3 s
unsure   6 words under p 0.4, listed
files    clip.words/words.json, transcript.md, captions.srt
```

Whisper mishears names and numbers, invents text in long music or silence, and puts no
speaker on a voice: what nobody proof-read is said.
