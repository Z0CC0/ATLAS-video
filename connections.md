# Connections for atlas-video

None of these is required, and none is installed for you: a command is shown, and you run it. "Tried" means it was run here, and what the test covered.

## Generate a picture or a clip from a prompt

### A service you already pay for, through its web page

`atlas media` can ask Gemini, ChatGPT or another service for a picture or a clip by typing the request into the service's page, in a browser where you are signed in, and pressing its download button. Nothing to connect: it needs a browser tool in the session (the browser built into the Claude app, or the Claude extension in your own browser) and your sign-in.

- **Advantages:** no API key and no second bill, it runs on the plan you have. The file is moved into the project and written in a ledger, `generated.jsonl`, with the request that made it.
- **Disadvantages:** the browser has to be open and signed in. Each request counts against your plan's limits. It is slower than an API, one request at a time, and it stops working when the service changes its page. The service decides the size, the seconds and the sound.
- **It stops and tells you** when you are not signed in (it never types a password), and when the file does not arrive: then check that the browser is not asking where to save each file, that it is not holding the download for a confirmation, and which folder it saves to.
- **The terms are yours to keep:** who may use the output, and whether the page may be driven by a program. Read them before a paid or published piece.
- **Tried:** on 2026-11-20, Gemini in Chrome, one picture (2752x1536, within 30 seconds) and one clip (1280x720, 24 fps, about a minute), both requested and downloaded with nobody touching the browser. The picture was collected by the tool; the clip, made before the tool existed, was moved by hand. The clip came back as 10 seconds with sound, when 8 silent seconds were asked. ChatGPT's page was not run through this. The browser built into the Claude app downloads a file without asking, but no generation was run in it: it was not signed in.

### WanGP

Local generation of video from text or images, with models such as Wan and LTX. Good when you want no upload and no per-video fee, and you have a GPU.

- **Connect:** install it apart from this plugin, then add its own MCP server: `python wgp.py --mcp`.
- **Advantages:** runs on your machine, nothing leaves it, no fee per video. It has twelve tools for generating, listing models and post-processing.
- **Disadvantages:** models of many GB and a GPU. Every chat with the server on pays for its tool definitions. Its licence is a community licence, not an open-source one: read it, especially before any paid use.
- **Tried:** the server starts and lists its twelve tools. No video has been generated through it here.

### Any other generator

If it offers an MCP server or a command line, `atlas media` can use it when you name it. Before you connect a hosted one, check three things: what each video costs, whether your prompts and files leave your machine, and what its terms say about using the output.

## Make video from code

`atlas media` looks for these by itself. Install the one you want.

| tool | best for | watch out for | tried here |
|---|---|---|---|
| [HyperFrames](https://github.com/heygen-com/hyperframes) | HTML compositions written by an agent | its own CLI and skills to install | yes, one 47-second short; the result was not judged final |
| [Remotion](https://github.com/remotion-dev/remotion) | video written in React | its own licence: companies above a size must pay, so read it | not on a real project |
| [Manim](https://github.com/ManimCommunity/manim) | mathematical animation | a Python and LaTeX setup | not on a real project |
| Blender | checking a 3D scene by numbers | a large install | not on a real project |
