import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Scene } from '../scene/Scene'
import { useStore, type Panel, type Phase } from '../store'
import {
  ask,
  cancel,
  warm,
  watchServers,
  watchPanels,
  watchConnection,
  watchModel,
  selectModel,
  connectedLabels,
  usingBridge,
  type Msg,
} from '../lib/brain'
import { MODELS, currentModel, modelInfo, onModelChange } from '../lib/models'
import {
  createSpeaker,
  candidateVoices,
  chooseVoice,
  currentVoiceName,
  setVoiceTuning,
  voiceTuning,
  VOICE_DEFAULTS,
  type Speaker,
} from '../lib/tts'
import { VIA_PROXY } from '../config'
import { hasAccessKey, setAccessKey } from '../lib/access'
import { sanitisePanelHtml } from '../ui/sanitise'
import './dashboard.css'

/**
 * The dashboard: JARVIS as a desk rather than a stage.
 *
 * The voice HUD at / is built for talking; this is built for working — typed
 * conversation, a live view of the brain (the same reactor, driven by what the
 * agent is actually doing), your tasks and notes, the model picker and the
 * voice controls. Everything personal lives in this browser's localStorage, so
 * each of your devices keeps its own copy and nothing is sent anywhere but to
 * JARVIS when you ask him something.
 */

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Storage full or unavailable: the widget still works for this visit.
    }
  }, [key, value])
  return [value, setValue] as const
}

const uid = () => Math.random().toString(36).slice(2, 10)

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ChatMsg = {
  id: string
  role: 'user' | 'jarvis' | 'system'
  text: string
  tools: string[]
  at: number
  ms?: number
  model?: string
  error?: boolean
}

type Task = { id: string; text: string; done: boolean }

type Activity = { id: string; at: number; kind: 'in' | 'think' | 'tool' | 'out' | 'sys' | 'err'; text: string }

type Profile = { name: string; address: string }

const QUICK = [
  'Give me a two-line briefing on today’s top news.',
  'What should I focus on today, given my task list?',
  'Explain something interesting I probably don’t know.',
  'Help me plan my week.',
  'Summarise my notes into three bullet points.',
]

const PHASE_LABEL: Record<Phase, string> = {
  offline: 'Offline',
  boot: 'Booting',
  dormant: 'Standing by',
  waking: 'Waking',
  listening: 'Listening',
  thinking: 'Thinking',
  tooling: 'Using tools',
  speaking: 'Responding',
}

function greeting(d: Date) {
  const h = d.getHours()
  if (h < 5) return 'Working late'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

const fmtTime = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export default function Dashboard() {
  const phase = useStore((s) => s.phase)
  const setPhase = useStore((s) => s.setPhase)
  const setLevel = useStore((s) => s.setLevel)

  const [profile, setProfile] = useStored<Profile>('jarvis.profile', { name: '', address: 'sir' })
  const [messages, setMessages] = useStored<ChatMsg[]>('jarvis.chat', [])
  const [tasks, setTasks] = useStored<Task[]>('jarvis.tasks', [])
  const [notes, setNotes] = useStored<string>('jarvis.notes', '')
  const [speakReplies, setSpeakReplies] = useStored<boolean>('jarvis.speakReplies', false)

  const [activity, setActivity] = useState<Activity[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [link, setLink] = useState<'connecting' | 'online' | 'lost' | 'direct'>(
    usingBridge ? 'connecting' : 'direct',
  )
  const [servers, setServers] = useState<string[]>(() => connectedLabels())
  const [panels, setPanels] = useState<Panel[]>([])
  const [model, setModel] = useState(currentModel())
  const [liveModel, setLiveModel] = useState<string | null>(usingBridge ? null : currentModel())
  const [modelError, setModelError] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [needsKey, setNeedsKey] = useState(VIA_PROXY && !hasAccessKey())
  const [streamChars, setStreamChars] = useState(0)
  const [listening, setListening] = useState(false)

  const historyRef = useRef<Msg[]>([])
  const introduced = useRef(false)
  const speakerRef = useRef<Speaker | null>(null)
  const chatEnd = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const log = useCallback((kind: Activity['kind'], text: string) => {
    setActivity((a) => [...a.slice(-59), { id: uid(), at: Date.now(), kind, text }])
  }, [])

  // ---- lifecycle ---------------------------------------------------------

  useEffect(() => {
    document.title = 'J.A.R.V.I.S. — Dashboard'
    setPhase('dormant')
    const clock = setInterval(() => setNow(new Date()), 1000)

    watchServers((s) => setServers(s))
    watchPanels((p) => {
      setPanels((list) => [p, ...list.filter((x) => x.id !== p.id)].slice(0, 6))
      log('out', `Display: ${p.title || 'panel'}`)
    })
    watchConnection((state) => {
      if (state === 'lost') {
        setLink('lost')
        setLiveModel(null)
        log('err', 'Bridge connection lost — memory of this session is gone.')
      } else {
        setLink('online')
        introduced.current = false
        log('sys', state === 'reconnected' ? 'Reconnected to a fresh session.' : 'Bridge online.')
      }
    })
    watchModel((m) => {
      setLiveModel(m.model)
      if (m.error) {
        setModelError(m.error)
        log('err', m.error)
      } else {
        setModelError('')
        log('sys', `Brain running on ${modelInfo(m.model)?.name ?? m.model}.`)
      }
    })
    const off = onModelChange((id) => setModel(id))

    if (usingBridge) {
      warm().catch((err: Error) => {
        setLink('lost')
        if (VIA_PROXY) setNeedsKey(!hasAccessKey())
        log('err', err.message)
      })
    }
    return () => {
      clearInterval(clock)
      off()
    }
  }, [setPhase, log])

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  // ---- asking ------------------------------------------------------------

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim()
      if (!text) return
      if (busy) cancel()

      const userMsg: ChatMsg = { id: uid(), role: 'user', text, tools: [], at: Date.now() }
      const reply: ChatMsg = {
        id: uid(),
        role: 'jarvis',
        text: '',
        tools: [],
        at: Date.now(),
        model: currentModel(),
      }
      setMessages((m) => [...m.slice(-199), userMsg, reply])
      setInput('')
      setBusy(true)
      setStreamChars(0)
      setPhase('thinking')
      log('in', text.length > 80 ? text.slice(0, 80) + '…' : text)
      log('think', `Thinking on ${modelInfo(currentModel())?.name ?? currentModel()}…`)

      // The persona is written for a voice, so tell it once per session that
      // this is a typed conversation and who it is talking to.
      let prompt = text
      if (!introduced.current) {
        const who = profile.name ? `The user's name is ${profile.name}. ` : ''
        const addr = profile.address ? `Address them as "${profile.address}". ` : ''
        prompt =
          `[Context, not part of the question: this message is typed on the user's personal dashboard, ` +
          `so your reply is read on screen${speakReplies ? ' and also spoken' : ''}. ${who}${addr}` +
          `Short paragraphs are fine here.]\n\n${text}`
        introduced.current = true
      }

      const speaker = speakReplies ? createSpeaker() : null
      speakerRef.current = speaker
      let raf = 0
      if (speaker) {
        const pump = () => {
          setLevel(speaker.level())
          raf = requestAnimationFrame(pump)
        }
        raf = requestAnimationFrame(pump)
      }

      const started = performance.now()
      let firstText = true
      try {
        const result = await ask(prompt, historyRef.current, {
          onText: (delta) => {
            if (firstText) {
              firstText = false
              setPhase('speaking')
              log('out', 'Answer streaming…')
            }
            speaker?.push(delta)
            setStreamChars((c) => c + delta.length)
            setMessages((m) =>
              m.map((x) => (x.id === reply.id ? { ...x, text: x.text + delta } : x)),
            )
          },
          onTool: (name) => {
            setPhase('tooling')
            firstText = true
            log('tool', name)
            setMessages((m) =>
              m.map((x) => (x.id === reply.id ? { ...x, tools: [...x.tools, name] } : x)),
            )
          },
        })
        const ms = Math.round(performance.now() - started)
        const turn: Msg[] = [
          { role: 'user', content: prompt },
          { role: 'assistant', content: result.text || '…' },
        ]
        historyRef.current = [...historyRef.current, ...turn].slice(-40)
        setMessages((m) =>
          m.map((x) =>
            x.id === reply.id ? { ...x, text: result.text || x.text || '(no answer)', ms } : x,
          ),
        )
        log('out', `Done in ${(ms / 1000).toFixed(1)}s${result.tools.length ? ` · ${result.tools.length} tool(s)` : ''}`)
        await speaker?.end()
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setMessages((m) =>
          m.map((x) => (x.id === reply.id ? { ...x, text: message, error: true } : x)),
        )
        log('err', message)
        if (VIA_PROXY && !hasAccessKey()) setNeedsKey(true)
      } finally {
        cancelAnimationFrame(raf)
        setLevel(0)
        speakerRef.current = null
        setBusy(false)
        setPhase('dormant')
      }
    },
    [busy, profile, speakReplies, setMessages, setPhase, setLevel, log],
  )

  const stop = () => {
    cancel()
    speakerRef.current?.cancel()
    log('sys', 'Stopped.')
  }

  // ---- voice input (push to talk) ---------------------------------------

  const recogniser = useMemo(() => {
    const W = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike
      webkitSpeechRecognition?: new () => SpeechRecognitionLike
    }
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition
    return Ctor ? Ctor : null
  }, [])

  const listen = () => {
    if (!recogniser || listening) return
    const r = new recogniser()
    r.lang = 'en-GB'
    r.interimResults = true
    r.continuous = false
    let finalText = ''
    r.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finalText += res[0].transcript
        else interim += res[0].transcript
      }
      setInput(finalText + interim)
    }
    r.onerror = () => setListening(false)
    r.onend = () => {
      setListening(false)
      setPhase('dormant')
      if (finalText.trim()) void send(finalText)
    }
    setListening(true)
    setPhase('listening')
    r.start()
  }

  // ---- model ------------------------------------------------------------

  const pickModel = (id: string) => {
    setPickerOpen(false)
    if (id === model) return
    selectModel(id)
    setModel(id)
    setModelError('')
    log('sys', `Switching brain to ${modelInfo(id)?.name ?? id}…`)
    setMessages((m) => [
      ...m,
      {
        id: uid(),
        role: 'system',
        text: `Model switched to ${modelInfo(id)?.name ?? id}`,
        tools: [],
        at: Date.now(),
      },
    ])
  }

  // ---- derived ----------------------------------------------------------

  const info = modelInfo(model)
  const switching = usingBridge && liveModel !== null && liveModel !== model && !modelError
  const replies = messages.filter((m) => m.role === 'jarvis' && m.ms)
  const avgMs = replies.length
    ? Math.round(replies.reduce((a, m) => a + (m.ms ?? 0), 0) / replies.length)
    : 0
  const toolsUsed = messages.reduce((a, m) => a + m.tools.length, 0)
  const openTasks = tasks.filter((t) => !t.done).length
  const who = profile.name || (profile.address && profile.address !== 'sir' ? profile.address : '')

  const stage = (name: 'input' | 'model' | 'tools' | 'output') => {
    const active =
      (name === 'input' && phase === 'listening') ||
      (name === 'model' && phase === 'thinking') ||
      (name === 'tools' && phase === 'tooling') ||
      (name === 'output' && phase === 'speaking')
    return `db-node${active ? ' is-active' : ''}`
  }

  return (
    <div className="db" data-phase={phase}>
      {/* ------------------------------------------------------------ top bar */}
      <header className="db-top">
        <div className="db-brand">
          <span className="db-logo">J.A.R.V.I.S.</span>
          <span className="db-sub">Personal dashboard</span>
        </div>
        <div className="db-greet">
          <div className="db-hello">
            {greeting(now)}
            {who ? `, ${who}` : ''}.
          </div>
          <div className="db-clock">
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            <span>
              {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
          </div>
        </div>
        <div className="db-actions">
          <span className={`db-pill is-${link}`}>
            <i />
            {link === 'direct' ? 'Direct API' : link === 'online' ? 'Bridge online' : link === 'lost' ? 'Offline' : 'Connecting'}
          </span>
          <div className="db-picker">
            <button className="db-model" onClick={() => setPickerOpen((o) => !o)} aria-expanded={pickerOpen}>
              <span className="db-model-label">Model</span>
              <strong>{info?.name ?? model}</strong>
              {switching && <em>switching…</em>}
              <span className="db-caret">▾</span>
            </button>
            {pickerOpen && (
              <div className="db-menu" role="listbox">
                {MODELS.map((m) => (
                  <button
                    key={m.id}
                    role="option"
                    aria-selected={m.id === model}
                    className={`db-option${m.id === model ? ' is-current' : ''}`}
                    onClick={() => pickModel(m.id)}
                  >
                    <span className={`db-fam fam-${m.family.toLowerCase()}`}>{m.family}</span>
                    <span className="db-opt-main">
                      <strong>{m.name}</strong>
                      <small>{m.blurb}</small>
                    </span>
                    <span className="db-price">
                      ${m.price[0]} / ${m.price[1]}
                      <small>per M tokens</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <a className="db-btn" href="/">
            Voice mode
          </a>
          <button className="db-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            ⚙
          </button>
        </div>
      </header>

      {modelError && <div className="db-banner is-error">{modelError}</div>}
      {needsKey && (
        <KeyBanner
          onSave={(k) => {
            setAccessKey(k)
            setNeedsKey(false)
            location.reload()
          }}
        />
      )}

      <main className="db-grid">
        {/* ------------------------------------------------------- the brain */}
        <section className="db-card db-brain-card">
          <h2>
            Neural core <span className="db-phase">{PHASE_LABEL[phase]}</span>
          </h2>
          <div className="db-brain">
            <Scene />
            <div className="db-brain-tag">
              <strong>{info?.name ?? model}</strong>
              <span>{liveModel ? 'live' : usingBridge ? 'waiting for bridge' : 'direct'}</span>
            </div>
          </div>
          <div className="db-pipeline" aria-label="What the brain is doing">
            <div className={stage('input')}>Input</div>
            <div className="db-edge" />
            <div className={stage('model')}>{info?.family ?? 'Model'}</div>
            <div className="db-edge" />
            <div className={stage('tools')}>Tools</div>
            <div className="db-edge" />
            <div className={stage('output')}>Output</div>
          </div>
          <div className="db-stats">
            <Stat label="Replies" value={String(replies.length)} />
            <Stat label="Avg time" value={avgMs ? `${(avgMs / 1000).toFixed(1)}s` : '—'} />
            <Stat label="Tool calls" value={String(toolsUsed)} />
            <Stat label="Streamed" value={busy ? `${streamChars} ch` : '—'} />
          </div>
          <h3>Activity</h3>
          <ol className="db-feed">
            {activity.length === 0 && <li className="db-empty">Quiet. Ask me something.</li>}
            {[...activity].reverse().map((a) => (
              <li key={a.id} className={`k-${a.kind}`}>
                <time>{fmtTime(a.at)}</time>
                <span>{a.text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------------- the chat */}
        <section className="db-card db-chat">
          <h2>
            JARVIS
            <label className="db-toggle">
              <input
                type="checkbox"
                checked={speakReplies}
                onChange={(e) => setSpeakReplies(e.target.checked)}
              />
              Speak replies
            </label>
            <button
              className="db-link"
              onClick={() => {
                setMessages([])
                historyRef.current = []
              }}
            >
              Clear
            </button>
          </h2>
          <div className="db-messages">
            {messages.length === 0 && (
              <div className="db-welcome">
                <p>At your service{who ? `, ${who}` : ''}. Type below, or tap the mic.</p>
                <div className="db-chips">
                  {QUICK.map((q) => (
                    <button key={q} onClick={() => void send(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) =>
              m.role === 'system' ? (
                <div key={m.id} className="db-sysmsg">
                  {m.text}
                </div>
              ) : (
                <div key={m.id} className={`db-msg is-${m.role}${m.error ? ' is-error' : ''}`}>
                  {m.tools.length > 0 && (
                    <div className="db-tools">
                      {m.tools.map((t, i) => (
                        <span key={i}>⚙ {t}</span>
                      ))}
                    </div>
                  )}
                  <div className="db-text">
                    {m.text || (m.role === 'jarvis' ? <span className="db-dots">thinking</span> : '')}
                  </div>
                  <div className="db-meta">
                    {fmtTime(m.at)}
                    {m.model && ` · ${modelInfo(m.model)?.name ?? m.model}`}
                    {m.ms && ` · ${(m.ms / 1000).toFixed(1)}s`}
                  </div>
                </div>
              ),
            )}
            <div ref={chatEnd} />
          </div>
          <form
            className="db-input"
            onSubmit={(e) => {
              e.preventDefault()
              void send(input)
            }}
          >
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              placeholder={listening ? 'Listening…' : 'Ask JARVIS anything…'}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send(input)
                }
              }}
            />
            {recogniser && (
              <button
                type="button"
                className={`db-mic${listening ? ' is-on' : ''}`}
                onClick={listen}
                aria-label="Speak"
                title={window.isSecureContext ? 'Speak' : 'The microphone needs https or localhost'}
              >
                🎙
              </button>
            )}
            {busy ? (
              <button type="button" className="db-send is-stop" onClick={stop}>
                Stop
              </button>
            ) : (
              <button type="submit" className="db-send" disabled={!input.trim()}>
                Send
              </button>
            )}
          </form>
        </section>

        {/* ------------------------------------------------------ right column */}
        <div className="db-side">
          <TasksCard
            tasks={tasks}
            setTasks={setTasks}
            onPlan={() =>
              void send(
                `Here is my task list:\n${tasks
                  .map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`)
                  .join('\n')}\nWhat should I do first, and why? Keep it brief.`,
              )
            }
            open={openTasks}
          />

          <section className="db-card">
            <h2>Notes</h2>
            <textarea
              className="db-notes"
              value={notes}
              placeholder="Anything worth remembering…"
              onChange={(e) => setNotes(e.target.value)}
            />
          </section>

          <section className="db-card">
            <h2>Systems</h2>
            <dl className="db-sys">
              <dt>Brain</dt>
              <dd>{usingBridge ? 'Claude Code bridge' : 'Claude API (direct)'}</dd>
              <dt>Model</dt>
              <dd>
                {info?.name ?? model}
                {info && <small> · ${info.price[0]}/${info.price[1]} per M tok</small>}
              </dd>
              <dt>Access</dt>
              <dd>{VIA_PROXY ? 'Remote (key protected)' : 'This computer'}</dd>
            </dl>
            <div className="db-servers">
              {servers.length === 0 ? (
                <span className="db-empty">No tool servers reported.</span>
              ) : (
                servers.map((s) => <span key={s}>{s}</span>)
              )}
            </div>
          </section>

          {panels.length > 0 && (
            <section className="db-card">
              <h2>
                Displays
                <button className="db-link" onClick={() => setPanels([])}>
                  Clear
                </button>
              </h2>
              {panels.map((p) => (
                <div key={p.id} className="db-panel hud-panel">
                  {p.title && <h4>{p.title}</h4>}
                  <div dangerouslySetInnerHTML={{ __html: sanitisePanelHtml(p.html) }} />
                </div>
              ))}
            </section>
          )}
        </div>
      </main>

      {settingsOpen && (
        <Settings
          profile={profile}
          setProfile={setProfile}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: (e: {
    resultIndex: number
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>
  }) => void
  onerror: () => void
  onend: () => void
  start: () => void
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="db-stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}

function TasksCard({
  tasks,
  setTasks,
  onPlan,
  open,
}: {
  tasks: Task[]
  setTasks: (fn: (t: Task[]) => Task[]) => void
  onPlan: () => void
  open: number
}) {
  const [draft, setDraft] = useState('')
  return (
    <section className="db-card">
      <h2>
        Tasks <span className="db-count">{open} open</span>
        {tasks.length > 0 && (
          <button className="db-link" onClick={onPlan}>
            Ask JARVIS to prioritise
          </button>
        )}
      </h2>
      <form
        className="db-add"
        onSubmit={(e) => {
          e.preventDefault()
          if (!draft.trim()) return
          setTasks((t) => [...t, { id: uid(), text: draft.trim(), done: false }])
          setDraft('')
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task…" />
        <button type="submit">+</button>
      </form>
      <ul className="db-tasks">
        {tasks.map((t) => (
          <li key={t.id} className={t.done ? 'is-done' : ''}>
            <label>
              <input
                type="checkbox"
                checked={t.done}
                onChange={() =>
                  setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))
                }
              />
              <span>{t.text}</span>
            </label>
            <button
              aria-label="Delete task"
              onClick={() => setTasks((all) => all.filter((x) => x.id !== t.id))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function KeyBanner({ onSave }: { onSave: (key: string) => void }) {
  const [key, setKey] = useState('')
  return (
    <form
      className="db-banner"
      onSubmit={(e) => {
        e.preventDefault()
        if (key.trim()) onSave(key)
      }}
    >
      This device needs your JARVIS access key (printed by <code>npm run start:remote</code> on
      your computer).
      <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="Access key" />
      <button type="submit">Unlock</button>
    </form>
  )
}

function Settings({
  profile,
  setProfile,
  onClose,
}: {
  profile: Profile
  setProfile: (p: Profile) => void
  onClose: () => void
}) {
  const [tuning, setTuning] = useState(voiceTuning())
  const [voices, setVoices] = useState(() =>
    typeof speechSynthesis === 'undefined' ? [] : candidateVoices(),
  )
  const [voiceName, setVoiceName] = useState(() => currentVoiceName())

  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return
    const refresh = () => setVoices(candidateVoices())
    speechSynthesis.addEventListener('voiceschanged', refresh)
    return () => speechSynthesis.removeEventListener('voiceschanged', refresh)
  }, [])

  const update = (t: Partial<typeof tuning>) => {
    const next = { ...tuning, ...t }
    setTuning(next)
    setVoiceTuning(next)
  }

  const test = () => {
    const s = createSpeaker()
    s.push(
      `Good ${greeting(new Date()).split(' ')[1] ?? 'day'}, ${profile.name || profile.address || 'sir'}. All systems are online, and I am at your disposal.`,
    )
    void s.end()
  }

  return (
    <div className="db-modal" onClick={onClose}>
      <div className="db-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>
          Settings
          <button className="db-link" onClick={onClose}>
            Close
          </button>
        </h2>

        <h3>You</h3>
        <label className="db-field">
          Your name
          <input
            value={profile.name}
            placeholder="e.g. Daniel"
            onChange={(e) => setProfile({ ...profile, name: e.target.value })}
          />
        </label>
        <label className="db-field">
          JARVIS calls you
          <input
            value={profile.address}
            placeholder="sir"
            onChange={(e) => setProfile({ ...profile, address: e.target.value })}
          />
        </label>

        <h3>Voice</h3>
        <p className="db-hint">
          JARVIS uses a calm British RP voice tuned to the character: unhurried, level, dry. It is
          not a copy of any real actor's voice. On a Mac, install <em>Daniel (Enhanced)</em> under
          System Settings → Accessibility → Spoken Content → Manage Voices for the best result, or
          add an ElevenLabs key to the bridge for a studio-grade British voice.
        </p>
        {voices.length > 0 && (
          <label className="db-field">
            System voice
            <select
              value={voiceName}
              onChange={(e) => {
                chooseVoice(e.target.value)
                setVoiceName(e.target.value)
              }}
            >
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="db-field">
          Pace <span>{tuning.rate.toFixed(2)}</span>
          <input
            type="range"
            min={0.7}
            max={1.2}
            step={0.01}
            value={tuning.rate}
            onChange={(e) => update({ rate: Number(e.target.value) })}
          />
        </label>
        <label className="db-field">
          Pitch <span>{tuning.pitch.toFixed(2)}</span>
          <input
            type="range"
            min={0.7}
            max={1.2}
            step={0.01}
            value={tuning.pitch}
            onChange={(e) => update({ pitch: Number(e.target.value) })}
          />
        </label>
        <div className="db-row">
          <button className="db-btn" onClick={test}>
            Test voice
          </button>
          <button className="db-btn" onClick={() => update(VOICE_DEFAULTS)}>
            Reset to JARVIS tuning
          </button>
        </div>

        <h3>Data</h3>
        <p className="db-hint">
          Your chat history, tasks, notes and settings are stored in this browser only. Each device
          keeps its own.
        </p>
      </div>
    </div>
  )
}
