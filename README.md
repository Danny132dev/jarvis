# J.A.R.V.I.S.

A browser voice assistant with an Iron Man holographic interface. Say
**"Hey Jarvis"**, he wakes, listens, and does real things through your tools —
searches the web, generates images, drives your phone, reads your mail. The face
is a web page (React + Vite + Three.js + custom GLSL). The brain is Claude Code,
run headless as a library.

**The only subscription you need is Claude Code.** No API keys, no OpenAI
account, no cloud bill — the brain runs on your existing Claude Code login, and
the heavy work (the model itself) runs on Anthropic's servers, so even a low-end
laptop only has to draw the interface. **ElevenLabs is an optional add-on** that
gives JARVIS a much better voice and sharper hearing; without it he speaks and
listens through the browser's own speech, and everything still works.

---

## The dashboard and the cloud brain

Beside the holographic HUD there is a **JARVIS dashboard**: a chat window you can
type or talk to, with your notes, your GitHub and JARVIS's status beside it. It
is built to run in the cloud, so you sign in from your PC, phone or any browser
and reach the same JARVIS with the same memory.

- **Talk to it.** Click the mic and just speak — no wake word. He answers out
  loud as the reply streams in, and **you can interrupt at any time**: start
  talking and he stops mid-sentence and takes your new question. Typing works
  the same way; **Stop** or **Esc** cuts him off.
- **The brain is your Obsidian vault.** JARVIS searches and reads your notes
  before answering anything personal, stores lasting facts in
  `JARVIS/Memory.md` (loaded at the start of every conversation), writes to your
  daily note when you say "note that…", and logs every conversation to
  `JARVIS/Conversations/<date>.md` — all as ordinary notes you see in Obsidian.
- **GitHub.** Notifications, pull requests waiting on your review, your open
  PRs, issues, files and commits. Opening issues and commenting are available
  when writes are on.
- **Claude Fable 5.2** is the default model (`JARVIS_MODEL` to change it).
- **Every other AI model.** With `OPENROUTER_API_KEY` set, JARVIS can put a
  question to any model on openrouter.ai: GPT, Gemini, Grok, Llama, DeepSeek,
  Mistral, Qwen and hundreds more. Claude models (Fable 5.2, Opus 5.5,
  Sonnet 5.5, Haiku 5.5) are included, or are called directly with
  `JARVIS_ANTHROPIC_API_KEY`. Say *"ask GPT what it thinks"* or *"compare
  Fable and Gemini on this"*, and the answer comes back to the chat.
- **Sign-in.** On the internet the whole app sits behind a passphrase and a
  signed, HttpOnly session cookie. The bridge refuses to listen on a public
  address without one.

**On a Mac, one line installs everything** (Homebrew, Node, Claude Code,
JARVIS, the brain connection and a *Start JARVIS* launcher on the Desktop).
Paste it into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Danny132dev/jarvis/claude/gallant-hypatia-e4goxj/scripts/install-mac.sh | bash
```

Locally: `npm start`, then open <http://localhost:5173/dashboard.html> (the HUD
stays at <http://localhost:5173>). Or `npm run serve` to build once and have the
bridge serve both at <http://localhost:8787> (dashboard) and `/hud`.

### Connect your Obsidian vault

Pick one:

- **The bridge runs on the same PC as Obsidian:** set
  `JARVIS_VAULT=/path/to/your/vault`. JARVIS reads and writes the folder directly.
- **The bridge runs in the cloud (or another machine):** keep the vault in a
  private GitHub repository with the **Obsidian Git** community plugin (set it to
  auto-pull and auto-push every few minutes), then set
  `JARVIS_VAULT_REPO=yourname/your-vault` and `GITHUB_TOKEN`. The bridge clones
  it, pulls every five minutes, and commits and pushes what JARVIS writes, so
  his notes show up in Obsidian on your PC and your edits reach him.

`JARVIS_VAULT_WRITES=0` makes the vault read-only; `JARVIS_LOG_CONVERSATIONS=0`
stops the conversation log.

### Connect GitHub

Create a personal access token (fine-grained: read access to the repositories
you want, plus **Contents: read & write** on the vault repository if you sync
it; classic: `repo` and `notifications`) and set `GITHUB_TOKEN`. Posting issues
and comments additionally needs `JARVIS_GITHUB_WRITES=1` or
`JARVIS_ALLOW_WRITES=1`.

### Run it in the cloud

The repository ships a `Dockerfile` and a Render blueprint (`render.yaml`); any
host that runs a container works the same way (Railway, Fly.io, a VPS).

1. **Claude login for the brain.** On your PC run `claude setup-token` and copy
   the token it prints. That is your Claude Code subscription, used by the
   hosted JARVIS — set it as `CLAUDE_CODE_OAUTH_TOKEN`. (An `ANTHROPIC_API_KEY`
   works too, billed to that API account.)
2. **Deploy.** On Render: *New → Blueprint*, choose this repository, and fill
   in the values it asks for:
   - `JARVIS_PUBLIC_URL` — the address you will open, e.g. `https://jarvis-abcd.onrender.com`
   - `JARVIS_PASSWORD` — your sign-in passphrase (make it long)
   - `CLAUDE_CODE_OAUTH_TOKEN` — from step 1
   - `GITHUB_TOKEN`, `JARVIS_VAULT_REPO` — for GitHub and the vault
   A 1 GB disk at `/data` keeps the vault clone and workspace across deploys.
3. **Open it** anywhere, sign in, and talk. On a phone, *Add to Home Screen*
   installs it like an app.

Elsewhere, build and run the container with the same variables, and put it
behind HTTPS (the browser only allows the microphone on HTTPS or localhost):

```bash
docker build -t jarvis .
```

```bash
docker run -p 8787:8787 -v jarvis-data:/data -e JARVIS_PUBLIC_URL=https://jarvis.example.com -e JARVIS_PASSWORD=... -e JARVIS_SESSION_SECRET=... -e CLAUDE_CODE_OAUTH_TOKEN=... -e GITHUB_TOKEN=... -e JARVIS_VAULT_REPO=you/vault jarvis
```

In the container, browser control and the camera are off (`JARVIS_DISABLE`),
since there is no Chrome or webcam on a server; and actions stay read-only
unless you set `JARVIS_ALLOW_WRITES=1` — which there means a shell inside the
container, not on your PC.

> **Voice in the dashboard** uses the browser's speech recognition, so talk to
> it from **Chrome or Edge** (Safari works on recent versions). With
> `ELEVENLABS_API_KEY` set on the server, JARVIS speaks with the ElevenLabs
> voice; otherwise with the browser's.

---

## Requirements

**In one line:** a Claude Code subscription, plus two free things every computer
can have — Node.js and Chrome. That's the whole list.

- **Claude Code, installed and logged in** — this is the only account you need.
  Install it with the official method — `npm install -g @anthropic-ai/claude-code`,
  or the platform installer at <https://docs.claude.com/en/docs/claude-code> —
  then run `claude` once and complete login. The bridge reuses that login. **No
  API key**, and usage is billed to your existing Claude account.
- **Node.js 20 or newer** — free, one installer from <https://nodejs.org>. This
  is a Node web app, so it is the one unavoidable tool.
- **Google Chrome or Microsoft Edge**, in a **real browser window** — not an
  embedded preview pane. Preview panes (including the one inside editors and
  Claude Code) block microphone access, so the page loads and looks right but
  never hears you. JARVIS also needs WebGL, which these browsers provide.
- **Optional: an ElevenLabs API key** — a good add-on, not a requirement. It
  gives a better voice and sharper transcription; the free tier is plenty for a
  demo. Without it, everything runs on the browser's own speech.

Run `npm run setup` after cloning and it checks all of this for you, in plain
language.

---

## Quick start

First, install, then start it:

```bash
npm install
npm start          # runs the brain and the face together
```

Then open the URL it prints (http://localhost:5173) in **Chrome**, click **INITIALISE**, and say **“Hey Jarvis”**.

Prefer two terminals? Run them separately instead:

```bash
npm install
```

Terminal 1 — the brain:

```bash
npm run bridge
```

Terminal 2 — the face:

```bash
npm run dev
```

Then open the app in a **real Chrome or Edge window**:

```bash
open http://localhost:5173
```

Click **INITIALISE**, allow the microphone when asked, and say **"Hey Jarvis"**.

> It has to be a real browser window. Embedded preview panes block the
> microphone, so JARVIS will look perfectly alive and simply never respond.

---

## How it works

JARVIS is two processes. The browser is the face and the voice; the bridge is
the brain and the hands.

```
  ┌─ browser (the face) ───────────────┐        ┌─ bridge (the brain) ─────────────┐
  │  "Hey Jarvis" wake word            │        │  Node · bridge/server.mjs        │
  │  local VAD  →  speech to text      │   ws   │  Claude Agent SDK                │
  │  reactor UI (Three.js + GLSL)      │◄─────► │   = Claude Code, headless        │
  │  text to speech                    │  8787  │  spawns your MCP servers         │
  │  heads-up display                  │        │  permission gate (decideTool)    │
  └────────────────────────────────────┘        └──────────────────────────────────┘
```

Everything you see and hear happens in the browser. The bridge is a single Node
process (`bridge/server.mjs`) that runs the **Claude Agent SDK**
(`@anthropic-ai/claude-agent-sdk`) — this spawns the real `claude` CLI as a child
process, so **the brain literally is Claude Code, headless.** They talk over a
WebSocket (plus a few HTTP endpoints) on `ws://localhost:8787`.

**Why a bridge at all?** A browser tab cannot spawn the local stdio MCP servers —
`higgsfield`, `elevenlabs`, `android`, `playwright`, `exa`, `serper`, and the
rest. The bridge can. And because it is the Agent SDK, it authenticates off your
existing Claude Code login: no API key, billed to that same Claude account.

**The model.** `claude-fable-5-2` at effort `high` by default. Override with the
`JARVIS_MODEL` and `JARVIS_EFFORT` environment variables. On startup the bridge
prints its choice, e.g. `[jarvis] model claude-fable-5-2 · effort high`.

### The voice pipeline

The loop is designed so that nothing silently dies and barge-in feels natural.

- **Detection is local.** An energy-based voice-activity detector
  (`src/lib/vad.ts`) decides when you are speaking. It is instant, cannot quietly
  fail, and is what makes **barge-in** work — speak while JARVIS is talking and he
  stops.
- **Transcription has two tiers, chosen automatically at boot.** The browser asks
  the bridge `/health` and picks the best available:
  - **ElevenLabs key present** → ElevenLabs Scribe, via the bridge `/stt` endpoint.
  - **Nothing configured** → the browser's own `SpeechRecognition` (Chrome/Edge),
    guarded by a heartbeat so it recovers when Chrome throttles it.
- **Speaking** uses the **ElevenLabs voice when a key is present**, and the
  browser's `speechSynthesis` otherwise. If a cloud call fails it falls back to
  the browser voice, and if the OS voice itself is broken it latches over to the
  cloud voice.

So it works with no keys and auto-upgrades when a key appears — there is no flag
to set. Capability detection lives in `src/lib/capabilities.ts`, which probes the
bridge's `GET /health` (returning `{ ok, tts, stt }`, both tracking the
ElevenLabs key) once at boot and picks the engines.

---

## What JARVIS can do

Beyond answering, JARVIS reaches every MCP server in your Claude Code
configuration, and can drive his own interface.

### Your tools

Every server in your `~/.claude.json` is handed to the SDK explicitly, or only the
ones you name in `JARVIS_MCP_SERVERS`. Depending on what you have installed, that
is roughly:

- **Web & search** — `exa`, `serper`, `serpapi`
- **Images & video** — `higgsfield`, `openrouter-image`, `palmier-pro`
- **Voice** — `elevenlabs`
- **Your phone** — `android`
- **The browser** — `playwright`

A few things you can say:

- *"What's happening in AI this week?"*
- *"Generate an image of the Mark VII suit."*
- *"Take a screenshot of my phone."*
- *"Open my GitHub notifications."*

> **Note on account connectors.** Servers you added through your **claude.ai
> account** (mail, drive, calendar and other account connectors) are not in `~/.claude.json`,
> but the CLI fetches them on its own and they join the session from the second
> turn. The bridge keeps them out by default; set `JARVIS_ACCOUNT_CONNECTORS=1`
> to let them in, and `JARVIS_MCP_SERVERS` to choose which `~/.claude.json`
> servers JARVIS gets.

### JARVIS controls the interface

He drives the UI through MCP tools the bridge exposes:

- `ui_theme` — accent, background, per-phase colours
- `ui_reactor` — colour, scale, intensity, spin, and style (`ring` | `sphere` | `wire`), visibility
- `ui_orbit` — put images in orbit around the reactor
- `ui_chrome` — show or hide rails, transcript, badges
- `ui_effect` — `glitch` | `pulse` | `scan` | `shake` | `flash`
- `ui_screen` — clear
- `ui_reset` — back to defaults

So *"make it red, hide the systems list, put that render in orbit"* is a spoken
command.

### The heads-up display

JARVIS authors panels with a `display` tool against a fixed `.hud-*` design
system. The browser sanitises the markup (DOMPurify, a class allowlist and a
strict CSP) before rendering. Rich media works — images, `<video>`, and
YouTube/Vimeo embeds. Remote images and video are fetched **server-side** through
the bridge (`/img` and `/media`, both SSRF-guarded), so hotlink-blocked news
thumbnails still appear and the page never beacons your IP to a host the model
chose.

---

## Controls

| Key / phrase | Does |
|---|---|
| **"Hey Jarvis"** | Wake him |
| **Space** | Talk without the wake word |
| Just speak | Interrupt him mid-sentence (barge-in) |
| **V** | Cycle the browser voice |
| **Escape** | Stand down |
| **D** | Live diagnostics panel |
| **T** | One-line audio self-test |

---

## The boot sequence

Power-up plays a four-beat Iron Man start-up (`src/ui/Boot.tsx`): an
"INITIATING SYSTEM" status bar with a segmented progress bar and boot log; then
concentric reticle rings resolving into "J.A.R.V.I.S"; then a suit schematic;
then the triangular arc reactor lighting up — with a start-up sound under it
(`public/audio/boot-music.mp3`).

---

## Configuration

Everything is optional in bridge mode. Frontend settings live in `.env.local`
(copy `.env.example`); bridge settings are environment variables.

### Bridge

| Variable | Default | Effect |
|---|---|---|
| `JARVIS_BRIDGE_PORT` | `8787` | Port for the WebSocket + HTTP endpoints |
| `JARVIS_BRIDGE_HOST` | `127.0.0.1` | Interface to listen on. Any other address puts the agent on your network |
| `JARVIS_ALLOWED_HOSTS` | none | Extra hostnames the bridge answers to; a request for any other name gets a 403 |
| `JARVIS_MODEL` | `claude-fable-5-2` | Model to run |
| `JARVIS_EFFORT` | `high` | Reasoning effort |
| `JARVIS_PASSWORD` | none | Turns sign-in on; required to listen on anything but loopback |
| `JARVIS_SESSION_SECRET` | random | Signs session cookies; set it so sign-ins survive restarts |
| `JARVIS_SESSION_DAYS` | `30` | How long a sign-in lasts |
| `JARVIS_PUBLIC_URL` | none | The public address; its host and origin are trusted automatically |
| `JARVIS_VAULT` | none | Folder of your Obsidian vault |
| `JARVIS_VAULT_REPO` | none | `owner/repo` holding the vault; cloned, pulled and pushed with `GITHUB_TOKEN` |
| `JARVIS_VAULT_BRANCH` | repo default | Branch of the vault repository |
| `JARVIS_VAULT_WRITES` | on | `0` makes the vault read-only |
| `JARVIS_LOG_CONVERSATIONS` | on | `0` stops logging conversations to the vault |
| `JARVIS_DAILY_FOLDER` | `Daily` | Folder for daily notes |
| `GITHUB_TOKEN` | none | Enables the GitHub tools and vault sync |
| `JARVIS_GITHUB_WRITES` | off | `1` lets JARVIS open issues and comment |
| `OPENROUTER_API_KEY` | none | Lets JARVIS ask any model on openrouter.ai |
| `JARVIS_ANTHROPIC_API_KEY` | none | Calls Claude models directly for `ask_model` (kept separate from `ANTHROPIC_API_KEY`, which would move JARVIS's own brain onto that key) |
| `JARVIS_ALLOW_WRITES` | off | `1` allows effectful tools (see below) |
| `JARVIS_MCP_SERVERS` | all configured | Comma-separated `~/.claude.json` servers to pass on; empty passes none |
| `JARVIS_ACCOUNT_CONNECTORS` | off | `1` lets your claude.ai account's connectors join the session |
| `JARVIS_DISABLE` | none | Comma-separated capabilities to leave out: `browser`, `camera`, `interface` |
| `JARVIS_ALLOWED_ORIGINS` | local dev | Extra WebSocket origins to accept |
| `JARVIS_ALLOW_NO_ORIGIN` | off | Accept connections with no `Origin` header |
| `JARVIS_WORKSPACE` | `~/.jarvis/workspace` | The agent's working directory; file tools are confined to it and the temp directory |
| `JARVIS_FILE_ROOTS` | none | Extra folders the file tools and the `/file` endpoint may use |
| `JARVIS_KEEP_TRANSCRIPTS` | off | `1` keeps the SDK's session transcripts in `~/.claude/projects` |
| `JARVIS_CLAUDE_EXECUTABLE` | bundled CLI | Run the agent through this executable instead, e.g. a sandbox wrapper that execs the real CLI |
| `JARVIS_CHROME_PIPE` | none | WSL only: the Windows pipe name the browser relay connects to |
| `JARVIS_DEBUG` | off | `1` logs every agent message to the bridge terminal, answer text and tool calls included |
| `JARVIS_VOICE_ID` | none | ElevenLabs voice id |
| `ELEVENLABS_API_KEY` | none | Optional; enables the ElevenLabs voice + Scribe |

### Frontend (`.env.local`)

| Variable | Effect |
|---|---|
| `VITE_BACKEND` | `bridge` (default) or `direct` |
| `VITE_BRIDGE_URL` | Where to reach the bridge |
| `VITE_TTS_ENGINE` | `system` or `kokoro` |
| `VITE_KOKORO_VOICE` | Voice for the Kokoro engine |
| `VITE_USE_ELEVENLABS` | Force the ElevenLabs voice on |
| `VITE_ANTHROPIC_API_KEY` | Direct mode only |

### Adding an ElevenLabs key

You do not have to touch a flag. Either:

- Set `ELEVENLABS_API_KEY` on the bridge before starting it, **or**
- Add the key to your `elevenlabs` MCP server's env in `~/.claude.json` — the
  bridge reads it from there too.

Either way, `/health` starts reporting the capability, the browser picks it up on
the next boot, and both the voice and transcription upgrade automatically.

---

## Enabling actions

The tool gate starts **read-only**. Search, generation and lookups run freely;
anything effectful — send, tap, delete, install, pay — is denied. Voice is a poor
interface for a confirmation dialog, so the decision is made ahead of time, in
`decideTool()` in `bridge/policy.mjs`. The bridge sets
`settingSources: []`, which makes its own gate the only authority — filesystem
settings and any global `bypassPermissions` cannot override it.

A `PreToolUse` hook applies that policy to every call, including the reads the
Claude Code CLI would otherwise approve by itself. In read-only mode the agent
has no shell, and its file tools reach only its workspace (`~/.jarvis/workspace`),
the temp directory and any folders in `JARVIS_FILE_ROOTS`. Paths that hold
credentials, such as `~/.ssh`, `~/.claude` and `.env` files, stay refused even
inside those folders.

To allow effectful tools (phone, browser driving, sending), run the bridge this
way instead:

```bash
npm run bridge:writes
```

The script passes `--writes` to the bridge, so it works in Windows `cmd` and
PowerShell too. With `npm start`, use `npm start -- --writes`. Writes add `Bash`,
`Write`, `Edit` and `NotebookEdit` to the agent's tools. The file tools stay
inside the same folders; the shell can reach anything your user account can.

> Read `decideTool()` before you do. *"Hey Jarvis, clean up my downloads folder"*
> means something rather different with writes enabled.

---

## Troubleshooting

**I can't hear him, or he can't hear me.** Press **D** for the diagnostics panel
— it states plainly whether he is hearing you and whether he is producing sound.
Press **T** for a one-line audio self-test.

**No voice at all.** You must be in **Chrome or Edge**, in a **real browser
window** (not an embedded preview), and you must have **allowed the microphone**.

**Bridge not reachable.** Check that `npm run bridge` is still running in its
terminal, and that nothing else is holding port `8787`. If the port is taken,
the bridge says so in one line at startup and exits. It listens on `127.0.0.1`
only. Reaching it from another machine takes `JARVIS_BRIDGE_HOST` and
`JARVIS_ALLOWED_HOSTS`, and your own authentication in front of it first.

**Browser control on Windows.** The bridge finds the Claude extension's named
pipe, `\\.\pipe\claude-mcp-browser-bridge-<user>`, by itself. If the boot log
says the extension is not running, open Chrome with the extension signed in.
Each browser request looks for the pipe again, so the bridge does not need a
restart.

**Running the bridge in WSL, with Chrome on Windows.** Browser control works:
the Windows native host exposes a named pipe rather than a Unix socket, and the
bridge reaches it through a short PowerShell relay (WSL interop must be on,
which it is by default). Open the app at `http://127.0.0.1:5173` if
`localhost` is slow to load — Windows tries IPv6 loopback first, and WSL does
not forward it.

---

## Tests

`npm test` runs the bridge's tests with Node's built-in runner. They cover the
network binding, the tool policy, the MCP server allowlist and the WSL browser
relay, which runs only under WSL. The network and allowlist tests start the
bridge on a random loopback port, and none of the tests opens an agent session.

---

## Security

The bridge's defences live in `bridge/server.mjs` and `bridge/policy.mjs`:

- It listens on `127.0.0.1` and answers only requests addressed to `localhost`,
  `127.0.0.1` or `[::1]`, which blocks DNS rebinding.
- The WebSocket accepts only local dev origins (add more with
  `JARVIS_ALLOWED_ORIGINS`).
- `/file`, `/img` and `/media` validate the scheme, confine to allowed roots,
  resolve the real path, and refuse private and loopback addresses (SSRF guard).
- The tool gate (`decideTool`) is default-deny for effectful MCP tools.
- A `PreToolUse` hook enforces the tool policy on every call. File tools stay
  inside the workspace, the temp directory and `JARVIS_FILE_ROOTS`, and
  `WebFetch` cannot reach loopback, LAN or cloud metadata addresses.
- claude.ai account connectors stay out of the session unless
  `JARVIS_ACCOUNT_CONNECTORS=1`, and `JARVIS_MCP_SERVERS` narrows which
  `~/.claude.json` servers the agent gets.
- Session transcripts are written to `~/.claude/projects` only when
  `JARVIS_KEEP_TRANSCRIPTS=1`.
- `JARVIS_DISABLE` removes browser control, the camera or the interface tools
  entirely, and `JARVIS_CLAUDE_EXECUTABLE` can run the agent inside a sandbox
  wrapper.
- A strict CSP in `index.html`; model-authored panel HTML is sanitised.

---

## Credits & licence

MIT.

The boot sound and any tracks in `public/audio/` ship with the project for the
demo. If you go on to monetise something built on this, clearing the rights to
that audio is your responsibility.
