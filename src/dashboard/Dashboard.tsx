import { useCallback, useEffect, useRef, useState } from 'react'
import { api, JarvisSocket, type Link } from './socket'
import { canListen, isEcho, Listener, Speaker } from './speech'
import { Markdown } from './Markdown'
import { sanitisePanelHtml } from '../ui/sanitise'
import type { Blade, Panel } from '../store'

type Role = 'user' | 'jarvis'
type Message = {
  id: string
  role: Role
  text: string
  tools: string[]
  streaming?: boolean
  interrupted?: boolean
  error?: string
  voice?: boolean
}
type Phase = 'idle' | 'thinking' | 'speaking'

type Status = {
  model: string
  effort: string
  writes: boolean
  auth: boolean
  servers: string[]
  vault: { enabled: boolean; ready?: boolean; repo?: string | null; notes?: number; writes?: boolean; lastSync?: string | null; syncError?: string | null }
  github: { enabled: boolean; writes: boolean }
  models?: { enabled: boolean; anthropic: boolean; openrouter: boolean }
  speech: { tts: boolean }
}

let mid = 0
const msgId = () => `m${Date.now().toString(36)}${++mid}`

const GREETING: Message = {
  id: 'hello',
  role: 'jarvis',
  text: 'Good to see you. Type below, or switch on voice and simply talk — you can cut in whenever you like.',
  tools: [],
}

export function Dashboard() {
  const socket = useRef<JarvisSocket>(null as unknown as JarvisSocket)
  const speaker = useRef<Speaker>(null as unknown as Speaker)
  const listener = useRef<Listener>(null as unknown as Listener)
  if (!socket.current) socket.current = new JarvisSocket()
  if (!speaker.current) speaker.current = new Speaker()
  if (!listener.current) listener.current = new Listener()

  const [messages, setMessages] = useState<Message[]>([GREETING])
  const [draft, setDraft] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [link, setLink] = useState<Link>('connecting')
  const [voiceOn, setVoiceOn] = useState(false)
  const [hearing, setHearing] = useState(false)
  const [interim, setInterim] = useState('')
  const [notice, setNotice] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [servers, setServers] = useState<string[]>([])
  const [panels, setPanels] = useState<Panel[]>([])
  const [blades, setBlades] = useState<Blade[]>([])
  const [cost, setCost] = useState(0)
  const [tab, setTab] = useState<'brain' | 'github' | 'display' | 'system'>('brain')
  const [sideOpen, setSideOpen] = useState(false)

  const voiceRef = useRef(false)
  const current = useRef<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const patch = useCallback((id: string, fn: (m: Message) => Message) => {
    setMessages((all) => all.map((m) => (m.id === id ? fn(m) : m)))
  }, [])

  /** Cut JARVIS off: silence the voice and stop the answer in flight. */
  const bargeIn = useCallback(() => {
    speaker.current.stop()
    if (socket.current.busy) socket.current.interrupt()
    const id = current.current
    if (id) {
      patch(id, (m) => ({ ...m, streaming: false, interrupted: m.streaming ? true : m.interrupted }))
      current.current = null
    }
    setPhase('idle')
  }, [patch])

  const send = useCallback(
    (raw: string, viaVoice = false) => {
      const text = raw.trim()
      if (!text) return
      bargeIn()
      const userMsg: Message = { id: msgId(), role: 'user', text, tools: [], voice: viaVoice }
      const reply: Message = { id: msgId(), role: 'jarvis', text: '', tools: [], streaming: true }
      current.current = reply.id
      setMessages((all) => [...all, userMsg, reply])
      setPhase('thinking')
      setNotice('')
      void socket.current.ask(text, {
        onText: (delta) => {
          patch(reply.id, (m) => ({ ...m, text: m.text + delta }))
          if (voiceRef.current) speaker.current.push(delta)
        },
        onTool: (name) => patch(reply.id, (m) => (m.tools.includes(name) ? m : { ...m, tools: [...m.tools, name] })),
        onDone: (final, usd) => {
          patch(reply.id, (m) => ({ ...m, text: m.text || final, streaming: false }))
          if (current.current === reply.id) current.current = null
          if (usd) setCost((c) => c + usd)
          if (voiceRef.current) speaker.current.flush()
          if (!speaker.current.speaking) setPhase('idle')
        },
        onError: (message) => {
          patch(reply.id, (m) => ({ ...m, streaming: false, error: message }))
          if (current.current === reply.id) current.current = null
          setPhase('idle')
        },
      })
    },
    [bargeIn, patch],
  )

  // Wiring that lives for the life of the page.
  useEffect(() => {
    const s = socket.current
    s.onLink = setLink
    s.onServers = setServers
    s.onPanel = (p) => {
      setPanels((all) => [p, ...all.filter((x) => x.id !== p.id)].slice(0, 12))
      setTab('display')
    }
    s.onBlade = (b) => {
      setBlades((all) => [b, ...all.filter((x) => x.id !== b.id)].slice(0, 12))
      setTab('display')
    }
    void s.connect().catch(() => {})

    speaker.current.onState = (st) => {
      if (st === 'speaking') setPhase('speaking')
      else setPhase(socket.current.busy ? 'thinking' : 'idle')
    }

    const l = listener.current
    l.onActive = setHearing
    l.onError = (m) => {
      setNotice(m)
      setVoiceOn(false)
      voiceRef.current = false
    }
    l.onInterim = (heard) => {
      setInterim(heard)
      const talking = speaker.current.speaking || socket.current.busy
      // Two words that aren't his own voice coming back is the user talking.
      if (talking && heard.split(/\s+/).length >= 2 && !isEcho(heard, speaker.current.recent)) {
        bargeIn()
      }
    }
    l.onFinal = (heard) => {
      setInterim('')
      if (speaker.current.speaking && isEcho(heard, speaker.current.recent)) return
      send(heard, true)
    }

    api<Status>('/api/status')
      .then((st) => {
        setStatus(st)
        speaker.current.useCloud = st.speech.tts
      })
      .catch((e) => setNotice(String(e.message ?? e)))

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') bargeIn()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bargeIn, send])

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, interim])

  const toggleVoice = () => {
    if (voiceOn) {
      listener.current.stop()
      speaker.current.stop()
      setVoiceOn(false)
      voiceRef.current = false
      setInterim('')
    } else {
      setVoiceOn(true)
      voiceRef.current = true
      listener.current.start()
    }
  }

  const busy = phase !== 'idle'
  const orbState = phase === 'speaking' ? 'speaking' : phase === 'thinking' ? 'thinking' : hearing ? 'listening' : 'idle'

  return (
    <div className={`dash ${sideOpen ? 'side-open' : ''}`}>
      <header className="top">
        <div className="brand">
          <span className="logo" />
          <span>J.A.R.V.I.S.</span>
        </div>
        <div className="pills">
          <Pill on={link === 'open'} warn={link === 'connecting'} label={link === 'open' ? 'ONLINE' : link === 'connecting' ? 'LINKING' : 'OFFLINE'} />
          {status && <Pill on label={status.model.replace(/^claude-/, '').toUpperCase()} />}
          {status && <Pill on={status.vault.enabled && !status.vault.syncError} warn={Boolean(status.vault.syncError)} label="BRAIN" />}
          {status && <Pill on={status.github.enabled} label="GITHUB" />}
          {status && <Pill on={Boolean(status.models?.enabled)} label="ALL MODELS" />}
        </div>
        <div className="top-right">
          <Clock />
          <button className="ghost mobile-only" onClick={() => setSideOpen((v) => !v)}>
            {sideOpen ? 'CHAT' : 'PANELS'}
          </button>
          {status?.auth && (
            <a className="ghost" href="/logout">
              SIGN OUT
            </a>
          )}
        </div>
      </header>

      <main className="chat">
        <div className="log" ref={scroller}>
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              <div className="who">{m.role === 'user' ? (m.voice ? 'YOU · VOICE' : 'YOU') : 'JARVIS'}</div>
              {m.tools.length > 0 && (
                <div className="tools">
                  {m.tools.map((t) => (
                    <span key={t} className="chip">
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div className="bubble">
                {m.text ? (
                  m.role === 'jarvis' ? <Markdown text={m.text} /> : <p>{m.text}</p>
                ) : m.streaming ? (
                  <span className="dots">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : null}
                {m.interrupted && <div className="meta">— interrupted</div>}
                {m.error && <div className="meta err">{m.error}</div>}
              </div>
            </div>
          ))}
          {interim && (
            <div className="msg user interim">
              <div className="who">YOU · LISTENING</div>
              <div className="bubble">
                <p>{interim}…</p>
              </div>
            </div>
          )}
        </div>

        {notice && (
          <div className="notice" onClick={() => setNotice('')}>
            {notice}
          </div>
        )}

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            send(draft)
            setDraft('')
          }}
        >
          <button
            type="button"
            className={`mic ${voiceOn ? 'on' : ''} ${hearing ? 'hearing' : ''}`}
            title={voiceOn ? 'Voice on — just talk. Click to turn off.' : 'Turn on voice conversation'}
            onClick={toggleVoice}
            disabled={!canListen()}
          >
            <MicIcon />
          </button>
          <textarea
            ref={input}
            value={draft}
            rows={1}
            placeholder={voiceOn ? 'Listening — talk, or type here…' : 'Ask JARVIS anything…'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send(draft)
                setDraft('')
              }
            }}
          />
          {busy ? (
            <button type="button" className="stop" onClick={bargeIn} title="Stop (Esc)">
              STOP
            </button>
          ) : (
            <button type="submit" className="send" disabled={!draft.trim()}>
              SEND
            </button>
          )}
        </form>
      </main>

      <aside className="side">
        <Orb state={orbState} />
        <div className="state-label">
          {orbState === 'speaking'
            ? 'SPEAKING — talk to interrupt'
            : orbState === 'thinking'
              ? 'WORKING'
              : orbState === 'listening'
                ? 'LISTENING'
                : voiceOn
                  ? 'VOICE READY'
                  : 'STANDING BY'}
        </div>
        <nav className="tabs">
          {(['brain', 'github', 'display', 'system'] as const).map((t) => (
            <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
              {t.toUpperCase()}
              {t === 'display' && panels.length + blades.length > 0 ? ` · ${panels.length + blades.length}` : ''}
            </button>
          ))}
        </nav>
        <div className="tab-body">
          {tab === 'brain' && <Brain status={status} onAsk={send} />}
          {tab === 'github' && <Github enabled={Boolean(status?.github.enabled)} onAsk={send} />}
          {tab === 'display' && <Display panels={panels} blades={blades} onClear={() => (setPanels([]), setBlades([]))} />}
          {tab === 'system' && <System status={status} servers={servers} cost={cost} link={link} />}
        </div>
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------

function Pill({ on, warn, label }: { on?: boolean; warn?: boolean; label: string }) {
  return <span className={`pill ${on ? 'on' : ''} ${warn ? 'warn' : ''}`}>{label}</span>
}

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return <span className="clock">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
}

function Orb({ state }: { state: string }) {
  return (
    <div className={`orb ${state}`}>
      <div className="ring r1" />
      <div className="ring r2" />
      <div className="ring r3" />
      <div className="core" />
    </div>
  )
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <path
        fill="currentColor"
        d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"
      />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Brain — the Obsidian vault

type NoteRef = { path: string; mtime: number; snippet?: string }

function Brain({ status, onAsk }: { status: Status | null; onAsk: (q: string) => void }) {
  const [query, setQuery] = useState('')
  const [list, setList] = useState<NoteRef[]>([])
  const [open, setOpen] = useState<{ path: string; text: string } | null>(null)
  const [error, setError] = useState('')
  const enabled = status?.vault.enabled

  const loadRecent = useCallback(() => {
    api<{ notes: NoteRef[] }>('/api/vault/recent?limit=25')
      .then((r) => setList(r.notes))
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (enabled) loadRecent()
  }, [enabled, loadRecent])

  const search = (q: string) => {
    if (!q.trim()) return loadRecent()
    api<{ results: NoteRef[] }>(`/api/vault/search?q=${encodeURIComponent(q)}`)
      .then((r) => setList(r.results))
      .catch((e) => setError(e.message))
  }

  const openNote = (path: string) => {
    setError('')
    api<{ path: string; text: string }>(`/api/vault/note?path=${encodeURIComponent(path)}`)
      .then(setOpen)
      .catch(async () => {
        // A [[wikilink]] names a note, not a path: find it.
        const name = path.split('/').pop() ?? path
        const r = await api<{ results: NoteRef[] }>(`/api/vault/search?q=${encodeURIComponent(name)}`).catch(() => ({ results: [] }))
        const hit = r.results.find((n) => n.path.toLowerCase().endsWith(`${name.toLowerCase()}.md`)) ?? r.results[0]
        if (hit) openNote(hit.path)
        else setError(`No note called "${name}".`)
      })
  }

  if (!status) return <div className="empty">Loading…</div>
  if (!enabled)
    return (
      <div className="empty">
        <h3>No brain connected</h3>
        <p>
          Point JARVIS at your Obsidian vault with <code>JARVIS_VAULT</code> (a folder) or{' '}
          <code>JARVIS_VAULT_REPO</code> (a GitHub repo synced by the Obsidian Git plugin). See the README.
        </p>
      </div>
    )

  if (open)
    return (
      <div className="note">
        <div className="note-head">
          <button className="ghost" onClick={() => setOpen(null)}>
            ← BACK
          </button>
          <span className="path">{open.path}</span>
          <button className="ghost" onClick={() => onAsk(`Read my note "${open.path}" and summarise it.`)}>
            ASK
          </button>
        </div>
        <div className="note-body">
          <Markdown text={open.text} onWikiLink={openNote} />
        </div>
      </div>
    )

  return (
    <div className="brain">
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault()
          search(query)
        }}
      >
        <input value={query} placeholder="Search your vault…" onChange={(e) => setQuery(e.target.value)} />
      </form>
      <div className="vault-meta">
        {status.vault.notes ?? 0} notes
        {status.vault.repo ? ` · synced with ${status.vault.repo}` : ''}
        {status.vault.syncError ? <span className="err"> · sync problem</span> : null}
        {status.vault.repo && (
          <button className="link" onClick={() => api('/api/vault/sync', { method: 'POST' }).then(loadRecent).catch((e) => setError(e.message))}>
            sync now
          </button>
        )}
      </div>
      {error && <div className="meta err">{error}</div>}
      <ul className="notes">
        {list.map((n) => (
          <li key={n.path} onClick={() => openNote(n.path)}>
            <div className="title">{n.path.replace(/\.md$/, '').split('/').pop()}</div>
            <div className="sub">{n.snippet ?? `${n.path.split('/').slice(0, -1).join('/') || '/'} · ${new Date(n.mtime).toLocaleString()}`}</div>
          </li>
        ))}
        {!list.length && <li className="none">Nothing here yet.</li>}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------------------
// GitHub

type Overview = {
  user: { login: string; name?: string; avatar?: string; url: string }
  notifications: Array<{ title: string; type: string; repo: string; reason: string; updated: string; url: string }>
  reviewRequested: Array<{ title: string; url: string; repo: string; number: number }>
  myPullRequests: Array<{ title: string; url: string; repo: string; number: number }>
  repos: Array<{ name: string; url: string; pushed: string; private: boolean }>
}

function Github({ enabled, onAsk }: { enabled: boolean; onAsk: (q: string) => void }) {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return
    api<Overview>('/api/github/overview')
      .then(setData)
      .catch((e) => setError(e.message))
  }, [enabled])

  if (!enabled)
    return (
      <div className="empty">
        <h3>GitHub not connected</h3>
        <p>
          Set <code>GITHUB_TOKEN</code> on the server to a personal access token. See the README.
        </p>
      </div>
    )
  if (error) return <div className="empty err">{error}</div>
  if (!data) return <div className="empty">Loading…</div>

  const Section = ({ title, items }: { title: string; items: Array<{ key: string; main: string; sub: string; url: string }> }) => (
    <section className="gh-section">
      <h4>
        {title} <span className="count">{items.length}</span>
      </h4>
      {items.length ? (
        <ul className="notes">
          {items.map((i) => (
            <li key={i.key}>
              <a href={i.url} target="_blank" rel="noopener noreferrer">
                <div className="title">{i.main}</div>
                <div className="sub">{i.sub}</div>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="none">Nothing waiting.</div>
      )}
    </section>
  )

  return (
    <div className="github">
      <div className="gh-user">
        {data.user.avatar && <img src={data.user.avatar} alt="" />}
        <div>
          <div className="title">{data.user.name ?? data.user.login}</div>
          <div className="sub">@{data.user.login}</div>
        </div>
        <button className="ghost" onClick={() => onAsk('Give me a briefing on my GitHub: what needs my attention?')}>
          BRIEF ME
        </button>
      </div>
      <Section
        title="REVIEW REQUESTED"
        items={data.reviewRequested.map((p) => ({ key: p.url, main: p.title, sub: `${p.repo}#${p.number}`, url: p.url }))}
      />
      <Section
        title="MY OPEN PRS"
        items={data.myPullRequests.map((p) => ({ key: p.url, main: p.title, sub: `${p.repo}#${p.number}`, url: p.url }))}
      />
      <Section
        title="NOTIFICATIONS"
        items={data.notifications.map((n, i) => ({ key: `${i}`, main: n.title, sub: `${n.repo} · ${n.type} · ${n.reason}`, url: n.url }))}
      />
      <Section
        title="RECENT REPOS"
        items={data.repos.map((r) => ({ key: r.name, main: r.name, sub: `pushed ${new Date(r.pushed).toLocaleDateString()}${r.private ? ' · private' : ''}`, url: r.url }))}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Display — what JARVIS puts on screen

function Display({ panels, blades, onClear }: { panels: Panel[]; blades: Blade[]; onClear: () => void }) {
  if (!panels.length && !blades.length)
    return (
      <div className="empty">
        <p>When JARVIS has something to show — an image, a table, a status board — it appears here.</p>
      </div>
    )
  return (
    <div className="display">
      <button className="ghost" onClick={onClear}>
        CLEAR
      </button>
      {blades.map((b) => (
        <div key={b.id} className="card">
          <h4>{b.title}</h4>
          {b.kind === 'markup' && b.html ? (
            <div className="hud-body" dangerouslySetInnerHTML={{ __html: sanitisePanelHtml(b.html) }} />
          ) : b.kind === 'gallery' && b.images ? (
            <div className="hud-body" dangerouslySetInnerHTML={{ __html: sanitisePanelHtml(`<div class="hud-gallery">${b.images.map((src) => `<img class="hud-thumb" src="${encodeURI(src)}">`).join('')}</div>`) }} />
          ) : b.kind === 'image' && b.url ? (
            <div className="hud-body" dangerouslySetInnerHTML={{ __html: sanitisePanelHtml(`<img class="hud-img" src="${encodeURI(b.url)}">`) }} />
          ) : b.url && /^https?:\/\//.test(b.url) ? (
            <a href={b.url} target="_blank" rel="noopener noreferrer">
              Open {b.kind} ↗
            </a>
          ) : null}
        </div>
      ))}
      {panels.map((p) => (
        <div key={p.id} className={`card accent-${p.accent}`}>
          <h4>{p.title}</h4>
          <div className="hud-body" dangerouslySetInnerHTML={{ __html: sanitisePanelHtml(p.html) }} />
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------

function System({ status, servers, cost, link }: { status: Status | null; servers: string[]; cost: number; link: Link }) {
  if (!status) return <div className="empty">Loading…</div>
  const rows: Array<[string, string]> = [
    ['Connection', link],
    ['Model', status.model],
    ['Effort', status.effort],
    ['Actions', status.writes ? 'enabled' : 'read-only'],
    ['Sign-in', status.auth ? 'required' : 'off (this machine only)'],
    ['Brain', status.vault.enabled ? `${status.vault.notes ?? 0} notes${status.vault.writes ? '' : ' (read-only)'}` : 'not connected'],
    ['Last sync', status.vault.lastSync ? new Date(status.vault.lastSync).toLocaleString() : '—'],
    ['GitHub', status.github.enabled ? (status.github.writes ? 'connected · can post' : 'connected · read-only') : 'not connected'],
    ['Other models', status.models?.enabled ? [status.models.anthropic && 'Claude', status.models.openrouter && 'OpenRouter (all)'].filter(Boolean).join(' + ') : 'off'],
    ['Voice', status.speech.tts ? 'ElevenLabs' : 'browser'],
    ['Session cost', `$${cost.toFixed(4)}`],
  ]
  return (
    <div className="system">
      <table>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {status.vault.syncError && <div className="meta err">Sync: {status.vault.syncError}</div>}
      <h4>TOOLS ONLINE</h4>
      <div className="tools">
        {(servers.length ? servers : status.servers).map((s) => (
          <span key={s} className="chip">
            {s}
          </span>
        ))}
      </div>
      <p className="hint">
        <a href={import.meta.env.DEV ? '/' : '/hud'}>Open the holographic HUD</a> for the full voice-first interface.
      </p>
    </div>
  )
}
