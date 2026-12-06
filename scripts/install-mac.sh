#!/usr/bin/env bash
# JARVIS installer for macOS.
#
# Installs JARVIS into ~/jarvis, connects it to the brain (the Obsidian vault
# on Danny's PC, synced through the private repo Danny132dev/obsidian-brain),
# puts a "Start JARVIS" launcher on the Desktop and starts it.
#
#   curl -fsSL https://raw.githubusercontent.com/Danny132dev/jarvis/claude/gallant-hypatia-e4goxj/scripts/install-mac.sh | bash
#
# Safe to run again: it updates what is there instead of starting over.
set -euo pipefail

BRANCH="${JARVIS_BRANCH:-claude/gallant-hypatia-e4goxj}"
DIR="$HOME/jarvis"
BRAIN_REPO="${JARVIS_VAULT_REPO:-Danny132dev/obsidian-brain}"
say() { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }

# When piped from curl, stdin is the script itself, so every interactive step
# below reads from the keyboard (</dev/tty) explicitly.

# Wrapped in a function so bash has read the whole script before anything
# runs: piped from curl, a command that reads stdin would otherwise eat the
# rest of the script.
main() {
say "Checking tools"
if ! command -v brew >/dev/null 2>&1; then
  say "Installing Homebrew (it will ask for your Mac password)"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" </dev/tty
  eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv)"
fi
for pkg in git node gh; do
  command -v "$pkg" >/dev/null 2>&1 || brew install "$pkg"
done
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" -lt 20 ]; then brew upgrade node || brew install node; fi

say "Downloading JARVIS into $DIR"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch -q origin "$BRANCH"
  git -C "$DIR" checkout -q "$BRANCH"
  git -C "$DIR" pull -q --ff-only origin "$BRANCH"
else
  git clone -q -b "$BRANCH" https://github.com/Danny132dev/jarvis.git "$DIR"
fi
cd "$DIR"
npm install --no-audit --no-fund </dev/null

say "Claude Code (JARVIS's brain runs on your Claude login)"
if ! command -v claude >/dev/null 2>&1; then npm install -g @anthropic-ai/claude-code; fi
if [ ! -f "$HOME/.claude.json" ] && [ ! -d "$HOME/.claude" ]; then
  echo "Log in to Claude Code now — a browser window will open. Type /exit when it says you're logged in."
  claude </dev/tty || true
fi

say "GitHub (for syncing the brain from your PC)"
gh auth status >/dev/null 2>&1 || gh auth login --web --git-protocol https </dev/tty
if gh repo view "$BRAIN_REPO" >/dev/null 2>&1; then
  echo "Brain found: $BRAIN_REPO"
else
  echo "Can't see $BRAIN_REPO yet — check you're signed in to GitHub as its owner. JARVIS still runs, without the brain."
fi

# Keys live outside the launcher so it can be shared or re-generated freely.
mkdir -p "$HOME/.jarvis"
KEYS="$HOME/.jarvis/keys.env"
if [ ! -f "$KEYS" ]; then
  cat > "$KEYS" <<'EOF'
# Optional keys for JARVIS. Uncomment and fill in, then restart JARVIS.
# Every other AI model (GPT, Gemini, Grok, Llama, Claude…) — from openrouter.ai:
# export OPENROUTER_API_KEY=
# Call Claude models directly from ask_model (console.anthropic.com):
# export JARVIS_ANTHROPIC_API_KEY=
# A better voice (elevenlabs.io):
# export ELEVENLABS_API_KEY=
EOF
  chmod 600 "$KEYS"
fi

say "Creating the launcher"
LAUNCHER="$DIR/start-jarvis.command"
cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
# Starts JARVIS and opens the dashboard. Close this window to stop him.
cd "$DIR"
eval "\$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv 2>/dev/null)"
export GITHUB_TOKEN="\$(gh auth token 2>/dev/null)"
export JARVIS_VAULT_REPO="$BRAIN_REPO"
export JARVIS_VAULT="\$HOME/.jarvis/brain-from-pc"
[ -f "\$HOME/.jarvis/keys.env" ] && source "\$HOME/.jarvis/keys.env"
URL="http://localhost:5173/dashboard.html"
( sleep 7; open -a "Google Chrome" "\$URL" 2>/dev/null || open "\$URL" ) &
exec npm start
EOF
chmod +x "$LAUNCHER"
ln -sf "$LAUNCHER" "$HOME/Desktop/Start JARVIS.command"

say "Done"
cat <<EOF
  Files:      $DIR   (brain copy: ~/.jarvis/brain-from-pc, synced with $BRAIN_REPO)
  Start:      double-click "Start JARVIS" on your Desktop
  Talk:       in Chrome, click the mic and speak — talk over him to interrupt
  All models: add your OpenRouter key to ~/.jarvis/keys.env

Starting JARVIS now…
EOF
open "$LAUNCHER"
}

main "$@"
