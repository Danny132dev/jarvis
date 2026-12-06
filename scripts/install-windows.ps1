# J.A.R.V.I.S. - one-step setup for a Windows PC.
#
# Paste this into PowerShell (Start menu -> type "PowerShell" -> Enter):
#
#   irm https://raw.githubusercontent.com/danny132dev/jarvis/claude/cool-gauss-solpkm/scripts/install-windows.ps1 | iex
#
# It installs what JARVIS needs (Node.js, Git, Claude Code, Tailscale), puts
# JARVIS in %USERPROFILE%\jarvis, signs you in to Claude, makes JARVIS start
# whenever you sign in to Windows, connects Tailscale so your phone can reach
# it with the microphone allowed, and opens the dashboard. Safe to run again:
# it updates whatever is already there.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Branch = 'claude/cool-gauss-solpkm'
$Repo = 'https://github.com/danny132dev/jarvis.git'
$Dir = Join-Path $env:USERPROFILE 'jarvis'
$TsExe = 'C:\Program Files\Tailscale\tailscale.exe'
$TsGui = 'C:\Program Files\Tailscale\tailscale-ipn.exe'

function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    $m" -ForegroundColor Green }
function Note($m) { Write-Host "    $m" -ForegroundColor Yellow }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function RefreshPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User') + ';' +
    (Join-Path $env:APPDATA 'npm')
}
function Fail($m) {
  Write-Host "`n$m" -ForegroundColor Red
  Write-Host 'Fix that, then run the same command again: it picks up where it left off.'
  throw $m
}

function Install-App($id, $name, [scriptblock]$present) {
  if (& $present) { Ok "$name is installed."; return }
  if (-not (Have winget)) {
    Fail "winget is missing. Install 'App Installer' from the Microsoft Store, then run this again."
  }
  Say "Installing $name..."
  winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
  RefreshPath
  if (-not (& $present)) { Fail "$name did not install. Try: winget install $id" }
  Ok "$name installed."
}

function Tailscale-Status {
  try { return (& $TsExe status --json 2>$null | Out-String | ConvertFrom-Json) } catch { return $null }
}

Write-Host ''
Write-Host '  J.A.R.V.I.S. setup' -ForegroundColor Cyan
Write-Host '  This takes 5-15 minutes. Leave this window open.'

# ------------------------------------------------------------------ programs

RefreshPath
Install-App 'OpenJS.NodeJS.LTS' 'Node.js' { Have node }
Install-App 'Git.Git' 'Git' { Have git }
Install-App 'Tailscale.Tailscale' 'Tailscale' { Test-Path $TsExe }

# ------------------------------------------------------------------- JARVIS

if (Test-Path (Join-Path $Dir '.git')) {
  Say 'Updating JARVIS...'
  git -C $Dir fetch --quiet origin $Branch
  git -C $Dir checkout --quiet $Branch
  git -C $Dir pull --quiet --ff-only origin $Branch
} else {
  Say "Downloading JARVIS to $Dir..."
  git clone --quiet -b $Branch $Repo $Dir
}
if ($LASTEXITCODE -ne 0) { Fail 'Could not download JARVIS from GitHub.' }
Set-Location $Dir

Say 'Installing JARVIS''s parts (a few minutes)...'
npm.cmd install --no-audit --no-fund --loglevel=error | Out-Host
if ($LASTEXITCODE -ne 0) {
  Note 'Retrying without optional build steps...'
  npm.cmd install --no-audit --no-fund --loglevel=error --ignore-scripts | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail 'npm install failed. The messages above say why.' }
}
Ok 'Done.'

# ------------------------------------------------------------ Claude sign-in

# Claude Code may already be here as claude.exe (its own installer) or as
# claude.cmd (npm). Use whichever exists, never the .ps1 shim, which Windows'
# default script policy refuses to run.
function Claude-Exe {
  foreach ($n in 'claude.exe', 'claude.cmd') {
    $c = Get-Command $n -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
  }
  return $null
}
function Claude-SignedIn($exe) {
  try { return ((& $exe auth status --json 2>$null | Out-String | ConvertFrom-Json).loggedIn -eq $true) } catch { return $false }
}
$claude = Claude-Exe
if (-not $claude) {
  Say 'Installing Claude Code (JARVIS''s brain runs on your Claude account)...'
  npm.cmd install -g @anthropic-ai/claude-code --no-audit --no-fund --loglevel=error | Out-Host
  RefreshPath
  $claude = Claude-Exe
  if (-not $claude) { Fail 'Claude Code did not install. Try: npm install -g @anthropic-ai/claude-code' }
}
if (-not (Claude-SignedIn $claude)) {
  Say 'Sign in to Claude: a browser window is opening. Sign in with your Claude account, then come back here.'
  & $claude auth login --claudeai
  if (-not (Claude-SignedIn $claude)) { Fail 'Claude sign-in did not finish.' }
}
Ok 'Signed in to Claude.'

# ---------------------------------------------------------------- his voice

$keyPath = Join-Path $Dir '.jarvis\elevenlabs-key'
if (-not (Test-Path $keyPath)) {
  Say 'His voice (optional, recommended): a lifelike British voice from ElevenLabs.'
  Write-Host '    1. Sign up free at https://elevenlabs.io (a browser tab is opening).'
  Write-Host '    2. Click your profile (bottom left) -> API Keys -> Create API key, and copy it.'
  Write-Host '    3. Paste it below. It stays on this PC. Press Enter on its own to skip.'
  Start-Process 'https://elevenlabs.io/app/settings/api-keys'
  $secure = Read-Host '    ElevenLabs API key' -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  if ($plain -and $plain.Trim()) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Dir '.jarvis') | Out-Null
    Set-Content -Path $keyPath -Value $plain.Trim() -NoNewline -Encoding ASCII
    Ok 'Saved. JARVIS designs his voice the first time he starts (about 20 seconds).'
  } else {
    Note 'Skipped. He uses this PC''s British voice; run this installer again any time to add the key.'
  }
} else {
  Ok 'ElevenLabs voice is set up.'
}

# --------------------------------------------------- your files, in OneDrive

# JARVIS runs on this PC and keeps everything on its drive. If OneDrive is set
# up, that place is OneDrive\JARVIS, so your chat, notes and the files you give
# him also show up on your Mac and phone through the OneDrive app.
if ($env:OneDrive -and (Test-Path $env:OneDrive)) {
  $cloud = Join-Path $env:OneDrive 'JARVIS'
  foreach ($pair in @(@('JARVIS_DATA_DIR', (Join-Path $cloud 'data')), @('JARVIS_WORKSPACE', (Join-Path $cloud 'files')))) {
    New-Item -ItemType Directory -Force -Path $pair[1] | Out-Null
    [Environment]::SetEnvironmentVariable($pair[0], $pair[1], 'User')
    Set-Item -Path "env:$($pair[0])" -Value $pair[1]
  }
  Ok "JARVIS's files live in $cloud (synced by OneDrive to your Mac and phone)."
} else {
  Ok "JARVIS's files live on this PC in $env:USERPROFILE\.jarvis."
}

# -------------------------------------------------------- start with Windows

Say 'Making JARVIS start whenever you sign in to Windows, and starting it now...'
# A running copy would hold the ports; the autostart launcher starts a fresh one.
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -match 'start\.mjs|bridge[\\/]server\.mjs|vite[\\/]bin' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Note 'If Windows asks whether Node.js may use the network, click Allow.'
npm.cmd run autostart | Out-Host
Ok 'JARVIS is running.'

# ------------------------------------------------------------------ Tailscale

Say 'Connecting Tailscale (this is what lets your phone use the microphone)...'
if (-not (Get-Process tailscale-ipn -ErrorAction SilentlyContinue)) { Start-Process $TsGui }
$st = Tailscale-Status
if (-not $st -or $st.BackendState -ne 'Running') {
  Note 'A Tailscale sign-in page will open. Sign in (Google, Microsoft or Apple is fine) and approve this PC.'
  Start-Process -WindowStyle Hidden $TsExe -ArgumentList 'up'
  $opened = $false
  for ($i = 0; $i -lt 180; $i++) {
    Start-Sleep -Seconds 2
    $st = Tailscale-Status
    if ($st -and $st.BackendState -eq 'Running') { break }
    if (-not $opened -and $st -and $st.AuthURL) { Start-Process $st.AuthURL; $opened = $true }
  }
}
if (-not $st -or $st.BackendState -ne 'Running') {
  Note 'Tailscale is not signed in yet. Sign in from its icon by the clock; JARVIS picks it up by itself.'
} else {
  Ok "Tailscale connected: $($st.Self.DNSName.TrimEnd('.'))"
  if (-not $st.CertDomains -or $st.CertDomains.Count -eq 0) {
    Say 'One switch to flip: HTTPS for your Tailscale network.'
    Note 'A page is opening. Make sure MagicDNS is on, then under "HTTPS Certificates" click Enable HTTPS.'
    Start-Process 'https://login.tailscale.com/admin/dns'
    for ($i = 0; $i -lt 300; $i++) {
      Start-Sleep -Seconds 3
      $st = Tailscale-Status
      if ($st.CertDomains -and $st.CertDomains.Count -gt 0) { break }
    }
  }
  if ($st.CertDomains -and $st.CertDomains.Count -gt 0) { Ok 'HTTPS is on.' }
  else { Note 'HTTPS is not on yet. Turn it on at that page whenever you like; JARVIS picks it up by itself.' }
}

# ------------------------------------------------------------------ finish

$keyFile = Join-Path $Dir '.jarvis\access-key'
for ($i = 0; $i -lt 30 -and -not (Test-Path $keyFile); $i++) { Start-Sleep -Seconds 1 }
$key = if (Test-Path $keyFile) { (Get-Content $keyFile -Raw).Trim() } else { '' }
$local = "http://localhost:5173/dashboard#key=$key"

# A desktop shortcut, for this PC.
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'JARVIS.url'
Set-Content -Path $lnk -Value "[InternetShortcut]`r`nURL=$local`r`n" -Encoding ASCII

Say 'Opening the dashboard...'
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://localhost:5173/' | Out-Null; break } catch { Start-Sleep -Seconds 1 }
}
Start-Process $local

Write-Host ''
Write-Host '  JARVIS is set up.' -ForegroundColor Green
Write-Host '  - It starts by itself whenever you sign in to this PC (desktop shortcut: JARVIS).'
Write-Host '  - Your phone: install Tailscale from the App Store / Play Store, sign in with the'
Write-Host '    same account, then in the dashboard on this PC click "Phone" and scan the QR code.'
Write-Host '    Tap Talk and just talk.'
Write-Host ''
