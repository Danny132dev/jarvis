import { useEffect, useRef, useState } from 'react'
import { useStore, type Phase } from '../store'
import { startVoice, type Voice } from '../lib/voice'
import { capabilitiesProbed, probeCapabilities } from '../lib/capabilities'

/**
 * Hands-free voice mode on the dashboard.
 *
 * One tap opens it and from then on it is a conversation: the microphone stays
 * open the whole time, you talk, JARVIS answers out loud, and talking over him
 * cuts him off. No wake word (you have already said you want to talk to him)
 * and no buttons to hold. It uses the same voice engine as the voice HUD at /,
 * which already deals with the hard parts: hearing his own voice through the
 * speakers, pauses mid-sentence, and the browser's recogniser quietly dying.
 *
 * Every turn also lands in the dashboard chat, so a spoken conversation can be
 * picked up by typing, and the other way round.
 */

const LABEL: Partial<Record<Phase, string>> = {
  listening: 'Listening',
  thinking: 'Thinking',
  tooling: 'Working on it',
  speaking: 'Speaking: just talk to interrupt',
}

export function VoiceOverlay({
  onClose,
  onUtterance,
  onBargeIn,
  isAnswering,
  lastReply,
  name,
}: {
  onClose: () => void
  onUtterance: (text: string) => void
  onBargeIn: () => void
  isAnswering: () => boolean
  lastReply: string
  name: string
}) {
  const phase = useStore((s) => s.phase)
  const level = useStore((s) => s.level)
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  mutedRef.current = muted

  // The handlers are read fresh through refs: the voice loop is started once
  // and must not be restarted every time the dashboard re-renders.
  const cb = useRef({ onUtterance, onBargeIn, isAnswering })
  cb.current = { onUtterance, onBargeIn, isAnswering }

  useEffect(() => {
    let voice: Voice | null = null
    let gone = false
    let poll = 0
    void (async () => {
      if (!window.isSecureContext) {
        setError(
          'The microphone only works on a secure link. On your phone, open JARVIS with the Tailscale https:// link.',
        )
        return
      }
      // Normally already done when the dashboard loaded. Awaiting it here
      // would spend the tap that opened this, which iPhones want for the mic.
      if (!capabilitiesProbed()) await probeCapabilities().catch(() => {})
      if (gone) return
      const v = await startVoice({
        mode: () => (mutedRef.current ? 'deaf' : cb.current.isAnswering() ? 'guard' : 'command'),
        onWake: (trailing) => {
          if (trailing.trim()) cb.current.onUtterance(trailing.trim())
        },
        onSpeechStart: () => {
          if (cb.current.isAnswering()) cb.current.onBargeIn()
        },
        onPartial: (t) => setCaption(t === '…' ? '' : t),
        onUtterance: (t) => {
          setCaption('')
          const said = t.replace(/^\s*(hey\s+)?jarvis[,.!?\s]*/i, '').trim()
          if (said) cb.current.onUtterance(said)
        },
        onError: (m) => setError(m),
      })
      if (gone) {
        v.stop()
        return
      }
      voice = v
      // The browser's recogniser reports itself running a moment after it is
      // asked to start, and on some phones never does. Wait for it, and say so
      // plainly rather than sitting on "starting" for ever.
      const t0 = Date.now()
      poll = window.setInterval(() => {
        if (v.live()) {
          clearInterval(poll)
          setReady(true)
          if (!cb.current.isAnswering()) useStore.getState().setPhase('listening')
        } else if (Date.now() - t0 > 8000) {
          clearInterval(poll)
          setError((e) =>
            e ||
            'Speech recognition didn’t start. Use Chrome, Edge or Safari, allow the microphone, and on an iPhone make sure Siri & Dictation is turned on.',
          )
        }
      }, 250)
    })()
    return () => {
      gone = true
      clearInterval(poll)
      voice?.stop()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const answering = phase === 'thinking' || phase === 'tooling' || phase === 'speaking'
  const status = error
    ? 'Microphone unavailable'
    : muted
      ? 'Muted'
      : !ready
        ? 'Starting the microphone…'
        : (LABEL[phase] ?? 'Listening')
  const scale = 1 + Math.min(0.5, level * 1.6)

  return (
    <div className="vo" data-phase={muted ? 'muted' : phase} role="dialog" aria-label="Voice mode">
      <div className="vo-top">
        <span className="vo-brand">J.A.R.V.I.S. · voice</span>
        <button className="vo-x" onClick={onClose} aria-label="Close voice mode">
          ✕
        </button>
      </div>

      <button
        className="vo-orb"
        style={{ transform: `scale(${scale})` }}
        onClick={() => (answering ? cb.current.onBargeIn() : setMuted((m) => !m))}
        aria-label={answering ? 'Interrupt' : muted ? 'Unmute' : 'Mute'}
      >
        <i />
        <i />
        <i />
      </button>

      <div className="vo-status">{status}</div>
      <div className="vo-caption">
        {error ? (
          <span className="vo-err">{error}</span>
        ) : caption ? (
          <>“{caption}”</>
        ) : answering && lastReply ? (
          <span className="vo-reply">{lastReply.slice(-280)}</span>
        ) : ready && !muted ? (
          <span className="vo-hint">Go ahead{name ? `, ${name}` : ''}. I’m listening.</span>
        ) : null}
      </div>

      <div className="vo-bar">
        <button className={`vo-btn${muted ? ' is-on' : ''}`} onClick={() => setMuted((m) => !m)}>
          {muted ? 'Unmute' : 'Mute'}
        </button>
        {answering && (
          <button className="vo-btn" onClick={() => cb.current.onBargeIn()}>
            Stop talking
          </button>
        )}
        <button className="vo-btn is-end" onClick={onClose}>
          End
        </button>
      </div>
    </div>
  )
}
