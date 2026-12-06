/**
 * The brain: an Obsidian vault JARVIS reads, searches and writes.
 *
 * An Obsidian vault is a folder of Markdown files, which is the whole reason it
 * makes a good long-term memory for an assistant — the same notes you write on
 * your PC are what JARVIS searches, and what he writes back lands in Obsidian as
 * ordinary notes you can read, edit or delete.
 *
 * Two ways to point at it:
 *
 *   JARVIS_VAULT=/path/to/vault        a folder on this machine (your real vault
 *                                      when the bridge runs on your PC)
 *   JARVIS_VAULT_REPO=owner/repo       a GitHub repository holding the vault —
 *                                      the usual setup with the Obsidian Git
 *                                      plugin. The bridge clones it, pulls every
 *                                      few minutes and pushes what JARVIS writes,
 *                                      so a cloud-hosted JARVIS and the Obsidian
 *                                      on your PC share one brain.
 *
 * Everything is confined to the vault: paths are resolved and checked, only
 * Markdown is read or written, and `.obsidian`, `.git` and `.trash` are never
 * touched.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve as resolvePath, sep } from 'node:path'

const HIDDEN = new Set(['.obsidian', '.git', '.trash', 'node_modules'])
const MAX_NOTE_BYTES = 512 * 1024
const MEMORY_NOTE = 'JARVIS/Memory.md'

const today = (d = new Date()) => d.toISOString().slice(0, 10)
const clock = (d = new Date()) => d.toISOString().slice(11, 16)

/** Configuration read once from the environment. */
export function vaultConfig(env = process.env) {
  const repo = env.JARVIS_VAULT_REPO?.trim() || null
  const path = env.JARVIS_VAULT?.trim()
    ? resolvePath(env.JARVIS_VAULT.trim().replace(/^~(?=$|\/)/, homedir()))
    : repo
      ? join(homedir(), '.jarvis', 'vault')
      : null
  return {
    path,
    repo,
    branch: env.JARVIS_VAULT_BRANCH?.trim() || null,
    token: env.GITHUB_TOKEN?.trim() || env.JARVIS_GITHUB_TOKEN?.trim() || null,
    writes: env.JARVIS_VAULT_WRITES !== '0',
    logConversations: env.JARVIS_LOG_CONVERSATIONS !== '0',
    dailyFolder: env.JARVIS_DAILY_FOLDER?.trim() || 'Daily',
  }
}

/** Resolve a vault-relative path, or throw if it leaves the vault. */
export function notePath(root, asked, { markdownOnly = true } = {}) {
  if (typeof asked !== 'string' || !asked.trim()) throw new Error('a note path is required')
  let rel = asked.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (markdownOnly && !/\.md$/i.test(rel)) rel += '.md'
  const full = resolvePath(root, rel)
  const back = relative(root, full)
  if (!back || back.startsWith('..') || isAbsolute(back)) throw new Error('that path is outside the vault')
  if (back.split(sep).some((part) => HIDDEN.has(part))) throw new Error('that folder is off limits')
  return full
}

/** Every Markdown file in the vault, with its vault-relative path and mtime. */
async function walk(root, dir = root, out = []) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (HIDDEN.has(e.name) || e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) await walk(root, full, out)
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
      try {
        const s = await stat(full)
        out.push({ path: relative(root, full).split(sep).join('/'), mtime: s.mtimeMs, size: s.size })
      } catch {
        /* vanished mid-walk */
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Git sync
// ---------------------------------------------------------------------------

function git(cfg, args, cwd = cfg.path) {
  // The token rides in a per-command header rather than the remote URL, so it is
  // never written into .git/config on disk.
  const auth = cfg.token
    ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${cfg.token}`).toString('base64')}`]
    : []
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...auth, '-c', 'user.name=JARVIS', '-c', 'user.email=jarvis@localhost', ...args],
      { cwd, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)),
    )
  })
}

/**
 * The vault, with search, read/write and optional GitHub sync.
 */
export function createVault(cfg = vaultConfig()) {
  const state = { ready: false, lastSync: null, syncError: null, notes: 0 }
  if (!cfg.path) {
    return { enabled: false, cfg, state, init: async () => {}, status: () => ({ enabled: false }) }
  }
  const root = cfg.path
  const cache = new Map() // path -> { mtime, text }
  let pushTimer = null
  let syncing = Promise.resolve()

  const remote = () => `https://github.com/${cfg.repo}.git`

  async function init() {
    try {
      if (cfg.repo) {
        if (!existsSync(join(root, '.git'))) {
          mkdirSync(dirname(root), { recursive: true })
          console.log(`[vault] cloning ${cfg.repo} into ${root}`)
          await git(cfg, ['clone', '--depth', '50', ...(cfg.branch ? ['-b', cfg.branch] : []), remote(), root], dirname(root))
        } else {
          await pull()
        }
        setInterval(() => void pull().catch(() => {}), 5 * 60_000).unref()
      } else {
        await mkdir(root, { recursive: true })
      }
      state.ready = true
      state.notes = (await walk(root)).length
      state.lastSync = new Date().toISOString()
      console.log(`[vault] ${state.notes} notes in ${root}${cfg.repo ? ` (synced with ${cfg.repo})` : ''}`)
    } catch (err) {
      state.syncError = err.message
      console.error(`[vault] could not open the vault: ${err.message}`)
      await mkdir(root, { recursive: true }).catch(() => {})
      state.ready = existsSync(root)
    }
  }

  function pull() {
    if (!cfg.repo) return Promise.resolve()
    syncing = syncing.then(async () => {
      try {
        await git(cfg, ['pull', '--rebase', '--autostash', remote(), ...(cfg.branch ? [cfg.branch] : [])])
        state.lastSync = new Date().toISOString()
        state.syncError = null
      } catch (err) {
        state.syncError = err.message
        console.warn(`[vault] pull failed: ${err.message}`)
      }
    })
    return syncing
  }

  /** Commit and push what JARVIS wrote, batched so a burst is one commit. */
  function schedulePush(reason) {
    if (!cfg.repo) return
    clearTimeout(pushTimer)
    pushTimer = setTimeout(() => {
      syncing = syncing.then(async () => {
        try {
          await git(cfg, ['add', '-A'])
          const status = await git(cfg, ['status', '--porcelain'])
          if (!status.trim()) return
          await git(cfg, ['commit', '-m', `JARVIS: ${reason}`])
          await git(cfg, ['pull', '--rebase', '--autostash', remote(), ...(cfg.branch ? [cfg.branch] : [])]).catch(() => {})
          await git(cfg, ['push', remote(), 'HEAD'])
          state.lastSync = new Date().toISOString()
          state.syncError = null
        } catch (err) {
          state.syncError = err.message
          console.warn(`[vault] push failed: ${err.message}`)
        }
      })
    }, 15_000)
    pushTimer.unref?.()
  }

  async function readNote(path) {
    const full = notePath(root, path)
    const s = await stat(full)
    if (s.size > MAX_NOTE_BYTES) throw new Error('that note is too large to read whole')
    const rel = relative(root, full).split(sep).join('/')
    const hit = cache.get(rel)
    if (hit && hit.mtime === s.mtimeMs) return { path: rel, text: hit.text, mtime: s.mtimeMs }
    const text = await readFile(full, 'utf8')
    cache.set(rel, { mtime: s.mtimeMs, text })
    return { path: rel, text, mtime: s.mtimeMs }
  }

  async function writeNote(path, content, mode = 'create', reason = 'update note') {
    if (!cfg.writes) throw new Error('writing to the vault is switched off (JARVIS_VAULT_WRITES=0)')
    const full = notePath(root, path)
    const rel = relative(root, full).split(sep).join('/')
    await mkdir(dirname(full), { recursive: true })
    const exists = existsSync(full)
    if (mode === 'create' && exists) throw new Error(`${rel} already exists — append to it or overwrite it instead`)
    if (mode === 'append') {
      const prefix = exists ? '\n' : ''
      await appendFile(full, prefix + content.replace(/\s+$/, '') + '\n', 'utf8')
    } else {
      await writeFile(full, content.replace(/\s+$/, '') + '\n', 'utf8')
    }
    cache.delete(rel)
    schedulePush(`${reason} (${rel})`)
    return rel
  }

  async function list(folder = '') {
    const notes = await walk(root)
    state.notes = notes.length
    const prefix = folder ? folder.replace(/^\/+|\/+$/g, '') + '/' : ''
    return notes.filter((n) => n.path.startsWith(prefix))
  }

  async function recent(limit = 15) {
    return (await list()).sort((a, b) => b.mtime - a.mtime).slice(0, limit)
  }

  /**
   * Plain term search, scored: title hits count most, then tags and headings,
   * then body occurrences. Good enough for a few thousand notes without an index.
   */
  async function search(query, limit = 10) {
    const terms = String(query ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1)
    if (!terms.length) return []
    const notes = await list()
    const results = []
    for (const n of notes) {
      if (n.size > MAX_NOTE_BYTES) continue
      let text
      try {
        text = (await readNote(n.path)).text
      } catch {
        continue
      }
      const lower = text.toLowerCase()
      const title = n.path.toLowerCase()
      let score = 0
      let first = -1
      for (const t of terms) {
        if (title.includes(t)) score += 8
        let i = lower.indexOf(t)
        let hits = 0
        while (i !== -1 && hits < 20) {
          if (first === -1 || i < first) first = i
          hits++
          i = lower.indexOf(t, i + t.length)
        }
        if (!hits && !title.includes(t)) {
          score = 0
          break
        }
        score += hits
      }
      if (score > 0) {
        const start = Math.max(0, first - 80)
        const snippet = text.slice(start, start + 240).replace(/\s+/g, ' ').trim()
        results.push({ path: n.path, score, snippet, mtime: n.mtime })
      }
    }
    return results.sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, limit)
  }

  async function memory() {
    try {
      return (await readNote(MEMORY_NOTE)).text
    } catch {
      return ''
    }
  }

  async function remember(fact) {
    const line = `- ${today()}: ${String(fact).trim().replace(/\n+/g, ' ')}`
    if (!existsSync(notePath(root, MEMORY_NOTE))) {
      await writeNote(
        MEMORY_NOTE,
        '# JARVIS memory\n\nLong-term facts JARVIS keeps about you. Edit freely — JARVIS reads this at the start of every conversation.\n',
        'overwrite',
        'start memory',
      )
    }
    return writeNote(MEMORY_NOTE, line, 'append', 'remember')
  }

  async function daily(text) {
    const path = `${cfg.dailyFolder}/${today()}.md`
    if (!existsSync(notePath(root, path))) await writeNote(path, `# ${today()}\n`, 'overwrite', 'daily note')
    return writeNote(path, `- ${clock()} ${String(text).trim()}`, 'append', 'daily note')
  }

  /** One exchange appended to today's conversation log. */
  async function logExchange(question, answer) {
    if (!cfg.writes || !cfg.logConversations || !question) return
    const path = `JARVIS/Conversations/${today()}.md`
    try {
      if (!existsSync(notePath(root, path))) {
        await writeNote(path, `# Conversations ${today()}\n`, 'overwrite', 'conversation log')
      }
      const q = String(question).trim()
      const a = String(answer ?? '').trim() || '_(no answer)_'
      await writeNote(path, `\n### ${clock()}\n**You:** ${q}\n\n**JARVIS:** ${a}`, 'append', 'conversation log')
    } catch (err) {
      console.warn(`[vault] could not log the conversation: ${err.message}`)
    }
  }

  function status() {
    return {
      enabled: true,
      ready: state.ready,
      repo: cfg.repo,
      notes: state.notes,
      writes: cfg.writes,
      lastSync: state.lastSync,
      syncError: state.syncError,
    }
  }

  return {
    enabled: true,
    cfg,
    state,
    init,
    pull,
    readNote,
    writeNote,
    list,
    recent,
    search,
    memory,
    remember,
    daily,
    logExchange,
    status,
  }
}

// ---------------------------------------------------------------------------
// MCP tools
// ---------------------------------------------------------------------------

const ok = (text) => ({ content: [{ type: 'text', text }] })
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: `Vault error: ${err?.message ?? err}` }] })
const guard = (fn) => async (args) => {
  try {
    return await fn(args)
  } catch (err) {
    return fail(err)
  }
}

export function vaultServer(vault) {
  const tools = [
    tool(
      'vault_search',
      'Search the user\'s Obsidian vault (their notes, and your long-term memory). ' +
        'Use this before answering anything about the user\'s projects, plans, people, ' +
        'preferences or past conversations. Returns matching note paths with snippets.',
      { query: z.string().describe('Words to search for'), limit: z.number().int().min(1).max(30).optional() },
      guard(async ({ query, limit }) => {
        const hits = await vault.search(query, limit ?? 10)
        if (!hits.length) return ok(`No notes match "${query}".`)
        return ok(hits.map((h) => `• ${h.path}\n  ${h.snippet}`).join('\n'))
      }),
    ),
    tool(
      'vault_read',
      'Read one note from the Obsidian vault by its path (as returned by vault_search or vault_list).',
      { path: z.string() },
      guard(async ({ path }) => {
        const note = await vault.readNote(path)
        return ok(`# ${note.path}\n\n${note.text}`)
      }),
    ),
    tool(
      'vault_list',
      'List notes in the vault, optionally inside one folder. Sorted most recently edited first.',
      { folder: z.string().optional(), limit: z.number().int().min(1).max(200).optional() },
      guard(async ({ folder, limit }) => {
        const notes = (await vault.list(folder ?? '')).sort((a, b) => b.mtime - a.mtime).slice(0, limit ?? 50)
        if (!notes.length) return ok('No notes there.')
        return ok(notes.map((n) => `${n.path}  (edited ${new Date(n.mtime).toISOString().slice(0, 16).replace('T', ' ')})`).join('\n'))
      }),
    ),
  ]

  if (vault.cfg.writes) {
    tools.push(
      tool(
        'vault_write',
        'Create, append to, or overwrite a Markdown note in the Obsidian vault. Use Obsidian ' +
          'conventions: [[wikilinks]] to other notes, #tags, YAML frontmatter if useful. ' +
          'Prefer "append" for adding to an existing note; "overwrite" only when the user asked ' +
          'to rewrite it. Put your own working notes under the JARVIS/ folder.',
        {
          path: z.string().describe('Vault-relative path, e.g. "Projects/Website.md"'),
          content: z.string(),
          mode: z.enum(['create', 'append', 'overwrite']).optional(),
        },
        guard(async ({ path, content, mode }) => {
          const rel = await vault.writeNote(path, content, mode ?? 'create', 'write note')
          return ok(`Saved ${rel}.`)
        }),
      ),
      tool(
        'remember',
        'Store a durable fact about the user in long-term memory (JARVIS/Memory.md), which is ' +
          'loaded at the start of every conversation. Use when the user says "remember", or ' +
          'shares a lasting preference, fact, goal or person worth knowing next time. One fact per call.',
        { fact: z.string() },
        guard(async ({ fact }) => {
          await vault.remember(fact)
          return ok('Remembered.')
        }),
      ),
      tool(
        'daily_note',
        'Append a timestamped line to today\'s daily note in the vault — for tasks, journal ' +
          'entries, ideas, or anything the user wants captured for today.',
        { text: z.string() },
        guard(async ({ text }) => {
          const rel = await vault.daily(text)
          return ok(`Added to ${rel}.`)
        }),
      ),
    )
  }

  return createSdkMcpServer({
    name: 'jarvis_vault',
    version: '1.0.0',
    instructions: 'The user\'s Obsidian vault — their second brain and your long-term memory.',
    alwaysLoad: true,
    tools,
  })
}
