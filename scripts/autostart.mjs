/**
 * Start JARVIS automatically whenever you sign in to this computer.
 *
 *   npm run autostart          install (and start it now)
 *   npm run autostart:remove   uninstall
 *
 * It runs `npm run start:remote`, so the computer that has this installed is
 * the host: it runs the brain, keeps your dashboard data, and your other
 * devices open it in a browser with the links in .jarvis/links.txt.
 *
 *   Windows — a hidden launcher in your Startup folder (no admin needed).
 *   macOS   — a LaunchAgent in ~/Library/LaunchAgents.
 *   Linux   — a systemd user service.
 *
 * It starts at sign-in rather than at power-on because it runs as you, on your
 * Claude Code login. For "on as soon as the PC is switched on", turn on
 * automatic sign-in for your account (see the README).
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NODE = process.execPath
const START = join(ROOT, 'scripts', 'start.mjs')
const LOG = join(ROOT, '.jarvis', 'jarvis.log')
const remove = process.argv.includes('--remove')
const writes = process.argv.includes('--writes')
const args = [START, '--remote', ...(writes ? ['--writes'] : [])]

mkdirSync(join(ROOT, '.jarvis'), { recursive: true })

function run(cmd, cmdArgs) {
  try {
    execFileSync(cmd, cmdArgs, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// ------------------------------------------------------------------ Windows

function windows() {
  const startup = join(
    process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
  )
  // A .vbs launcher, because a .cmd in Startup opens a console window that
  // stays on screen — and closing it would stop JARVIS.
  const file = join(startup, 'JARVIS.vbs')
  if (remove) {
    rmSync(file, { force: true })
    console.log(`Removed ${file}. JARVIS will no longer start when you sign in.`)
    console.log('It keeps running until you restart or end the node processes in Task Manager.')
    return
  }
  const q = (s) => `""${s}""`
  const command = `cmd /c cd /d ${q(ROOT)} && ${q(NODE)} ${args.map(q).join(' ')} >> ${q(LOG)} 2>&1`
  writeFileSync(
    file,
    `' Starts J.A.R.V.I.S. in the background at sign-in. Remove with: npm run autostart:remove\r\n` +
      `CreateObject("WScript.Shell").Run "${command}", 0, False\r\n`,
  )
  console.log(`Installed ${file}.`)
  run('wscript.exe', [file])
  console.log('JARVIS is starting in the background now, and will start every time you sign in.')
}

// -------------------------------------------------------------------- macOS

function mac() {
  const label = 'com.jarvis.assistant'
  const file = join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`)
  const domain = `gui/${process.getuid()}`
  if (remove) {
    run('launchctl', ['bootout', `${domain}/${label}`])
    rmSync(file, { force: true })
    console.log('Removed. JARVIS will no longer start when you log in.')
    return
  }
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  // launchd starts with a bare PATH, and start.mjs spawns `node` by name.
  const path = [dirname(NODE), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(NODE)}</string>
${args.map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${esc(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${esc(path)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${esc(LOG)}</string>
  <key>StandardErrorPath</key><string>${esc(LOG)}</string>
</dict>
</plist>
`,
  )
  run('launchctl', ['bootout', `${domain}/${label}`])
  if (!run('launchctl', ['bootstrap', domain, file])) run('launchctl', ['load', '-w', file])
  console.log(`Installed ${file}.`)
  console.log('JARVIS is starting in the background now, and will start every time you log in.')
}

// -------------------------------------------------------------------- Linux

function linux() {
  const file = join(homedir(), '.config', 'systemd', 'user', 'jarvis.service')
  if (remove) {
    run('systemctl', ['--user', 'disable', '--now', 'jarvis.service'])
    rmSync(file, { force: true })
    console.log('Removed. JARVIS will no longer start when you log in.')
    return
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    `[Unit]
Description=J.A.R.V.I.S.
After=network-online.target

[Service]
WorkingDirectory=${ROOT}
Environment=PATH=${dirname(NODE)}:/usr/local/bin:/usr/bin:/bin
ExecStart=${NODE} ${args.join(' ')}
Restart=on-failure
RestartSec=5
StandardOutput=append:${LOG}
StandardError=append:${LOG}

[Install]
WantedBy=default.target
`,
  )
  run('systemctl', ['--user', 'daemon-reload'])
  const ok = run('systemctl', ['--user', 'enable', '--now', 'jarvis.service'])
  console.log(`Installed ${file}.`)
  console.log(
    ok
      ? 'JARVIS is running now and will start every time you log in.'
      : 'Could not enable it with systemctl; run: systemctl --user enable --now jarvis.service',
  )
}

if (!remove && !existsSync(join(ROOT, 'node_modules'))) {
  console.error('Run `npm install` first.')
  process.exit(1)
}

if (process.platform === 'win32') windows()
else if (process.platform === 'darwin') mac()
else linux()

if (!remove) {
  console.log(
    `\nLog: ${LOG}\n` +
      'Links for your phone and other computers appear in .jarvis/links.txt a few\n' +
      'seconds after it starts.',
  )
}
