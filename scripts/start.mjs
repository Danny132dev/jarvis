/**
 * One command to run JARVIS: the bridge (brain) and the Vite dev server (face)
 * together, so a student types `npm start` and nothing else.
 *
 * Two long-running processes normally mean two terminals. This launcher spawns
 * both as children, tags their output so you can tell them apart, and shuts
 * them down together on Ctrl-C — no extra dependency, just Node.
 *
 * Pass --writes to allow JARVIS to take real actions (drive the phone, the
 * browser, send things): `npm start -- --writes`.
 */

import { execFileSync, spawn } from 'node:child_process'
import process from 'node:process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { networkInterfaces, hostname } from 'node:os'

/**
 * Put MediaPipe's WebAssembly where the page can actually load it.
 *
 * Hand tracking needs a WASM runtime, and the usual recipe fetches it from a
 * CDN. That fails here twice over. The page's CSP names no CDN in `script-src`,
 * and the runtime arrives as a script — so it is blocked, and the failure
 * surfaces as gesture control simply never starting. And a CDN import is a live
 * supply-chain dependency: executable code, re-resolved on every load, that we
 * do not control and cannot pin against being changed under us.
 *
 * Copying it out of node_modules solves both. It is served from our own origin,
 * so `'self'` covers it; and it is the exact bytes of the version in the
 * lockfile. It stays out of git — 34 MB of build output does not belong in a
 * repository — and is re-copied whenever it is missing, which costs nothing
 * after the first run.
 */
function vendorWasm() {
  const from = 'node_modules/@mediapipe/tasks-vision/wasm'
  const to = 'public/mediapipe'
  if (!existsSync(from)) return // gesture control is optional; carry on without it
  if (existsSync(`${to}/vision_wasm_internal.wasm`)) return
  try {
    mkdirSync(to, { recursive: true })
    cpSync(from, to, { recursive: true })
    console.log('  vendored the hand-tracking runtime into public/mediapipe.')
  } catch (err) {
    console.warn(`  could not vendor the hand-tracking runtime: ${err.message}`)
  }
}

const writes = process.argv.includes('--writes')

/**
 * --remote: open JARVIS to your other devices — phone, PC, another Mac.
 *
 * The face listens on the network and forwards /bridge to the brain, which
 * stays on loopback. An access key guards it: anyone who can reach the brain
 * can drive the agent on your Claude account, so a device on the same Wi-Fi
 * gets nothing without it. The key is kept in .jarvis/access-key so the links
 * you saved on your phone keep working across restarts; delete the file to
 * revoke every device at once.
 */
const remote = process.argv.includes('--remote')

function accessKey() {
  if (process.env.JARVIS_ACCESS_KEY?.trim()) return process.env.JARVIS_ACCESS_KEY.trim()
  const file = '.jarvis/access-key'
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim()
    if (saved) return saved
  }
  const key = randomBytes(18).toString('base64url')
  mkdirSync('.jarvis', { recursive: true })
  writeFileSync(file, key + '\n', { mode: 0o600 })
  return key
}

function lanAddresses() {
  const out = []
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address)
    }
  }
  return out
}

// A dim label per process, so the interleaved logs stay readable.
const paint = (tag, colour) => (line) =>
  line
    .toString()
    .split('\n')
    .filter((l) => l.length)
    .map((l) => `\x1b[${colour}m${tag}\x1b[0m ${l}`)
    .join('\n')

const children = []

function run(name, command, args, colour, env) {
  const label = paint(name, colour)
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    shell: false,
  })
  child.stdout.on('data', (d) => process.stdout.write(label(d) + '\n'))
  child.stderr.on('data', (d) => process.stderr.write(label(d) + '\n'))
  child.on('exit', (code) => {
    // If either half dies the other is useless, so take the whole thing down
    // rather than leave a half-running app that looks alive but cannot answer.
    console.log(`\x1b[${colour}m${name}\x1b[0m exited (${code}); stopping the rest.`)
    shutdown(code ?? 0)
  })
  children.push(child)
  return child
}

let stopping = false
function shutdown(code) {
  if (stopping) return
  stopping = true
  for (const c of children) {
    try {
      c.kill('SIGTERM')
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 300)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

/**
 * Tell the bridge which port the face will actually be on.
 *
 * The bridge only trusts WebSocket origins on localhost:5173-5199 and
 * 4173-4199, which is the right default — a socket that any local page can open
 * is a socket that drives every MCP server on the machine. But a launcher that
 * assigns a port outside that range produces the single most confusing failure
 * this project has: the interface loads, the reactor spins, the microphone
 * hears you, and the brain answers nothing, because the handshake is being 403'd
 * somewhere neither half reports. Passing the port through closes that gap
 * without widening what the bridge trusts by default.
 */
const port = process.env.PORT
const bridgeEnv = writes ? { JARVIS_ALLOW_WRITES: '1' } : {}
// Your claude.ai connectors (mail, calendar, drive and the rest) join the
// session too. JARVIS_ACCOUNT_CONNECTORS=0 keeps them out.
bridgeEnv.JARVIS_ACCOUNT_CONNECTORS = process.env.JARVIS_ACCOUNT_CONNECTORS ?? '1'
const faceEnv = {}
let key = ''
if (remote) {
  key = accessKey()
  bridgeEnv.JARVIS_ACCESS_KEY = key
  faceEnv.JARVIS_REMOTE = '1'
  faceEnv.VITE_BRIDGE_PROXY = '1'
}
if (port) {
  bridgeEnv.JARVIS_ALLOWED_ORIGINS = `http://localhost:${port},http://127.0.0.1:${port}`
  console.log(`  serving the face on port ${port}; the bridge will accept it.\n`)
}

vendorWasm()

console.log('\nJ.A.R.V.I.S. starting — the brain and the face.\n')
run('bridge', process.execPath, ['bridge/server.mjs'], '36', bridgeEnv)
// npm is a shell script on most systems; call the vite binary directly so we do
// not need shell:true (which would break the argument handling above).
run('face', process.execPath, ['node_modules/vite/bin/vite.js'], '35', faceEnv)

console.log(
  '\nWhen it says the dev server is ready, open the URL it prints in Chrome,\n' +
    'click INITIALISE, and say "Hey Jarvis". Ctrl-C stops everything.\n' +
    `Your dashboard is at http://localhost:${port || 5173}/dashboard\n`,
)

/**
 * Tailscale: an https address for JARVIS that works from anywhere.
 *
 * Browsers only allow the microphone on https pages (or on localhost), so on a
 * phone over plain Wi-Fi JARVIS can read but not listen. If Tailscale is
 * installed and signed in on this computer, `tailscale serve` publishes the
 * face at https://<this-computer>.<your-tailnet>.ts.net — a real certificate,
 * reachable only by devices signed in to your own Tailscale account, at home or
 * away. It is set up on every start, so there is nothing to remember.
 * JARVIS_TAILSCALE=0 turns it off.
 */
function tailscaleBinary() {
  const candidates = [
    'tailscale',
    'C:\\Program Files\\Tailscale\\tailscale.exe',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    '/usr/local/bin/tailscale',
    '/opt/homebrew/bin/tailscale',
  ]
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore', timeout: 5000 })
      return bin
    } catch {
      // Not this one.
    }
  }
  return null
}

function tailscaleServe(p) {
  if (process.env.JARVIS_TAILSCALE === '0') return { url: null, note: '' }
  const bin = tailscaleBinary()
  if (!bin) return { url: null, note: 'Tailscale is not installed on this computer.' }
  let name = ''
  try {
    const status = JSON.parse(
      execFileSync(bin, ['status', '--json'], { encoding: 'utf8', timeout: 8000 }),
    )
    if (status.BackendState !== 'Running') {
      return { url: null, note: 'Tailscale is installed but not signed in — open the app and log in.' }
    }
    name = String(status.Self?.DNSName ?? '').replace(/\.$/, '')
  } catch {
    return { url: null, note: 'Could not read Tailscale status.' }
  }
  if (!name) return { url: null, note: 'Tailscale has no MagicDNS name for this computer.' }
  try {
    execFileSync(bin, ['serve', '--bg', String(p)], { encoding: 'utf8', timeout: 20000 })
  } catch (err) {
    const out = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim()
    return {
      url: null,
      note:
        'tailscale serve failed. Usually HTTPS certificates are off for your tailnet: ' +
        'turn on MagicDNS and HTTPS in the Tailscale admin console (DNS page), then restart.' +
        (out ? `\n    tailscale said: ${out.split('\n').slice(0, 3).join(' ')}` : ''),
    }
  }
  return { url: `https://${name}`, note: '' }
}

/**
 * Write down where your other devices can reach JARVIS: links.txt for you to
 * read, links.json for the dashboard's "Phone" QR code.
 */
function writeLinks(ts, p) {
  const wifi = [`${hostname().replace(/\.local$/, '')}.local`, ...lanAddresses()].map(
    (h) => `http://${h}:${p}/dashboard#key=${key}`,
  )
  const best = ts.url ? `${ts.url}/dashboard#key=${key}` : null
  const voice = ts.url ? `${ts.url}/#key=${key}` : null
  try {
    mkdirSync('.jarvis', { recursive: true })
    writeFileSync(
      '.jarvis/links.txt',
      (best
        ? `ANYWHERE, WITH VOICE (Tailscale, https) — use these on your phone and other computers:\n` +
          `  Dashboard:  ${best}\n  Voice HUD:  ${voice}\n\n`
        : `Tailscale: ${ts.note}\n\n`) +
        'Same Wi-Fi only (typing works; the microphone needs the https link above):\n' +
        wifi.map((l) => `  ${l}`).join('\n') +
        '\n',
      { mode: 0o600 },
    )
    writeFileSync(
      '.jarvis/links.json',
      JSON.stringify({ ready: Boolean(best), phone: best, voice, wifi, note: ts.note, at: Date.now() }),
      { mode: 0o600 },
    )
  } catch {
    // Not worth failing the start over.
  }
  return { best, voice, wifi }
}

if (remote) {
  const p = port || 5173
  const ts = tailscaleServe(p)
  const { best, voice, wifi } = writeLinks(ts, p)
  console.log(
    '\n  REMOTE ACCESS IS ON.\n' +
      (best
        ? `\n  Anywhere, with voice (Tailscale):\n    ${best}\n    ${voice}   (voice HUD)\n`
        : `\n  Tailscale: ${ts.note}\n`) +
      '\n  Same Wi-Fi only (no microphone on phones):\n' +
      wifi.map((l) => `    ${l}`).join('\n') +
      '\n\n  The #key=… part is your access key — the page remembers it after the first\n' +
      '  visit, so bookmark the link without it. Keep it private: it lets a device\n' +
      '  use JARVIS on your Claude account. Delete .jarvis/access-key to revoke it.\n' +
      '  These links are also saved in .jarvis/links.txt, and the dashboard shows\n' +
      '  them as a QR code under "Phone".\n',
  )
  // Tailscale is often signed in, or given its HTTPS certificate, after JARVIS
  // has already started (at first install, or when the PC boots before the
  // network is up). Keep trying in the background, so the phone link appears
  // without anyone having to restart anything.
  if (!ts.url && process.env.JARVIS_TAILSCALE !== '0') {
    const retry = setInterval(() => {
      const again = tailscaleServe(p)
      if (again.url) {
        clearInterval(retry)
        const links = writeLinks(again, p)
        console.log(`\n  Tailscale is ready. On your phone, open:\n    ${links.best}\n`)
      } else {
        writeLinks(again, p)
      }
    }, 20_000)
  }
}
