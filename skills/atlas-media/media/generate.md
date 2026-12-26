# Generated pictures and clips

A picture or a clip made by a generation service, asked for through the service's own web
page in a browser where the person is signed in. It runs on their subscription: no key, no
separate bill, and it counts against their plan's limits. It is the one part of this skill
that sends something out: the words of the request go to the service, and nothing else.

Used only when the person asks for generated media, or says yes to the offer. Never as a
silent substitute for something that was to be drawn, filmed or supplied.

## Before the first request

1. **A browser tool.** One that drives a browser on the person's machine: the one built
   into the app, or the extension in their own browser. None in the session: say so in
   one line, name the two, and stop. Which browser is used is said once, because the
   sign-in lives in that browser and in no other.
2. **Which service.** The one the person names. Unnamed: for a clip, the one whose page
   offers video on their plan; for a picture, either. What a page offers changes: it is
   read from the page, never assumed.
3. **Signed in.** Open the service's page and look before typing: an account control
   means signed in; a "Sign in" control, a consent wall, or a redirect to a sign-in host
   means not. Not signed in: stop and say exactly this, with the real names: "You are
   not signed in to <host> in <browser>. Sign in there and tell me when it is done." A
   password, a code or a passkey is never typed by the agent, and a sign-in page is never
   worked around. If their own browser is signed in and the built-in one is not, say that
   the other browser can be used instead and let them choose.
4. **What it will cost them.** One line before a run of more than a handful: how many
   requests, and that each one counts against the plan.

## One request

1. **The words.** Written for the shot, not for a search: subject, action, setting,
   light, lens or framing, the frame's proportions, and for a clip the camera's movement
   and the seconds. What must not be there is said plainly ("no text, no logo, no
   voice"). A set of pictures that must belong together repeats one sentence of style in
   every request. A clip that must match a picture starts from that picture when the page
   takes an image.
2. **Send it, once.** One request at a time, the next only after the last has ended. No
   burst of tabs: an account that fires many requests together gets limited. The box and
   the buttons are found by their name in the page's structure, not by a position on a
   screenshot: the window may be any size, and behind another one it cannot be pictured
   at all while its structure still reads. After typing, the box is read back before it
   is sent: a click that missed leaves it empty, and the wait that follows is for nothing.
3. **Wait by looking at the page**, not by counting: a picture is there when its element
   has loaded, a clip when the player has a duration. A picture that has not come in
   three minutes, a clip in ten: stop waiting, read what the page says and report it.
4. **The page said no.** A refusal, a limit reached, a queue: its own words are passed on
   as they are. The request is not reworded to get round a refusal.

## Getting the file

1. `node media/tools/gen-collect.mjs mark`, and keep the number.
2. Press the page's own download control, the one a person would press. A file is not
   pulled out of the page by another route when that control exists.
3. `node media/tools/gen-collect.mjs take --since <mark> --kind image|video --to
   <project>/media/<name> --service <name> --prompt "<the words sent>"`. It waits for a
   new finished file in the browser's download folders, moves it into the project and
   adds a line to `generated.jsonl` beside it. `--from <dir>` when the browser saves
   somewhere else; `where` lists the folders it looks in.
4. **It exits 3: nothing arrived.** Do not press download again. Pass its message on:
   the browser is asking where to save, or is holding the file for a confirmation, or
   blocks automatic downloads for that site, or saves to a folder not looked in. The
   person fixes the setting, or says where the file went; then step 3 again with the
   same mark.
5. Close the tab that was opened for it. A tab the person had open is left alone.

## Before it is used

- **Look at it.** A picture is opened and read; a clip is probed (`ffprobe`: size, frame
  rate, seconds, sound) and three frames are looked at. Text, hands, faces, the edges.
- **Say what differs from what was asked**: the seconds, the proportions, a sound nobody
  asked for, a mark in a corner. Services decide those; the report does not hide them.
- **It is material, not the film.** It goes through the same cut, grade and export as
  everything else, and the legibility gate still applies to any text laid over it.
- A clip that must loop is checked at the seam; one that does not is played forward and
  back, or cross-faded, and that is said.

## What is not done

- No real person's face or voice, no existing character, no brand's mark, unless the
  person owns it or has the right and says so.
- A provenance mark the service puts in the file, visible or not, is never removed.
- Wherever the result is shown, generated material is said to be generated: the ledger
  line is the source for the credit.
- Nothing of the person's is uploaded as a reference without a yes for that file.
- The terms of the service are the person's to keep: they cover who may use the output
  and how, and some restrict automated use of the page. Said once, when the first request
  of a project is about to be sent for a paid or published piece.

## Report

Which service and browser; each file with its request, size and seconds; what differed
from the ask; what was refused, in the page's words; how many requests were sent.
