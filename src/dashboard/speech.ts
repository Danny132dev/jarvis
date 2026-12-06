import { apiUrl } from './socket'

/**
 * Voice for the dashboard: speaking as the answer streams in, and listening
 * the whole time — including while JARVIS is talking, which is what makes it
 * possible to cut him off mid-sentence.
 */

// ---------------------------------------------------------------------------
// Speaking
// ---------------------------------------------------------------------------

/** Markdown is for the eyes. Strip it before it reaches the voice. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' The code is on screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, a, _b, c) => c ?? a)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export type SpeakerState = 'idle' | 'speaking'

export class Speaker {
  private buffer = ''
  private queue: string[] = []
  private playing = false
  private generation = 0
  private audio: HTMLAudioElement | null = null
  /** What has been, or is being, said — for telling an echo from the user. */
  recent = ''
  useCloud = false
  voice: SpeechSynthesisVoice | null = null
  onState: (s: SpeakerState) => void = () => {}

  constructor() {
    if ('speechSynthesis' in window) {
      const pick = () => {
        const voices = speechSynthesis.getVoices()
        this.voice =
          voices.find((v) => /en-GB/i.test(v.lang) && /male|daniel|george|arthur|ryan/i.test(v.name)) ??
          voices.find((v) => /en-GB/i.test(v.lang)) ??
          voices.find((v) => /^en/i.test(v.lang)) ??
          null
      }
      pick()
      speechSynthesis.addEventListener?.('voiceschanged', pick)
    }
  }

  get speaking() {
    return this.playing || this.queue.length > 0
  }

  /** Feed streamed text; whole sentences are spoken as soon as they finish. */
  push(delta: string) {
    this.buffer += delta
    // Don't split inside an open code block.
    if ((this.buffer.match(/```/g) ?? []).length % 2 === 1) return
    const re = /([\s\S]*?[.!?…:](?=\s)|[\s\S]*?\n\n)/
    for (;;) {
      const m = re.exec(this.buffer)
      if (!m || m[0].trim().length < 2) break
      this.buffer = this.buffer.slice(m[0].length)
      this.enqueue(m[0])
    }
  }

  /** The answer is complete: say whatever is left. */
  flush() {
    const rest = this.buffer
    this.buffer = ''
    if (rest.trim()) this.enqueue(rest)
  }

  /** Silence, immediately. */
  stop() {
    this.generation++
    this.buffer = ''
    this.queue = []
    this.playing = false
    if (this.audio) {
      this.audio.pause()
      this.audio.src = ''
      this.audio = null
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel()
    this.onState('idle')
  }

  private enqueue(text: string) {
    const line = speakable(text)
    if (!line) return
    this.queue.push(line)
    if (!this.playing) void this.next()
  }

  private async next() {
    const gen = this.generation
    const line = this.queue.shift()
    if (line === undefined) {
      this.playing = false
      this.onState('idle')
      return
    }
    this.playing = true
    this.onState('speaking')
    this.recent = (this.recent + ' ' + line).slice(-400)
    try {
      if (this.useCloud) await this.playCloud(line, gen)
      else await this.playSystem(line)
    } catch {
      // A cloud voice that fails drops to the browser's for the rest of the page.
      if (this.useCloud && gen === this.generation) {
        this.useCloud = false
        await this.playSystem(line).catch(() => {})
      }
    }
    if (gen === this.generation) void this.next()
  }

  private playSystem(line: string): Promise<void> {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) return resolve()
      const u = new SpeechSynthesisUtterance(line)
      if (this.voice) u.voice = this.voice
      u.rate = 1.04
      u.pitch = 0.95
      u.onend = () => resolve()
      u.onerror = () => resolve()
      speechSynthesis.speak(u)
    })
  }

  private async playCloud(line: string, gen: number): Promise<void> {
    const res = await fetch(apiUrl('/tts'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: line }),
    })
    if (!res.ok) throw new Error(`tts ${res.status}`)
    const blob = await res.blob()
    if (gen !== this.generation) return
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    this.audio = audio
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve()
      audio.onerror = () => reject(new Error('audio failed'))
      audio.onpause = () => resolve()
      audio.play().catch(reject)
    })
    URL.revokeObjectURL(url)
  }
}

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------

type Recognition = {
  continuous: boolean
  interimResults: boolean
  lang: string
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: any) => void) | null
  onend: (() => void) | null
  onerror: ((e: any) => void) | null
}

export const canListen = () =>
  typeof window !== 'undefined' &&
  Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)

/**
 * Continuous recognition that keeps itself alive. Chrome ends a session after
 * a stretch of silence or a network hiccup; while enabled it simply restarts.
 */
export class Listener {
  private rec: Recognition | null = null
  private enabled = false
  onInterim: (text: string) => void = () => {}
  onFinal: (text: string) => void = () => {}
  onError: (message: string) => void = () => {}
  onActive: (on: boolean) => void = () => {}

  start() {
    if (this.enabled) return
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!Ctor) {
      this.onError('This browser has no speech recognition. Use Chrome or Edge for voice.')
      return
    }
    this.enabled = true
    const rec: Recognition = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = navigator.language || 'en-GB'
    rec.onresult = (e: any) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        const text = r[0]?.transcript ?? ''
        if (r.isFinal) {
          if (text.trim()) this.onFinal(text.trim())
        } else interim += text
      }
      if (interim.trim()) this.onInterim(interim.trim())
    }
    rec.onerror = (e: any) => {
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
        this.enabled = false
        this.onError('Microphone access was refused. Allow it in the address bar to talk to JARVIS.')
        this.onActive(false)
      }
    }
    rec.onend = () => {
      if (this.enabled) {
        setTimeout(() => {
          try {
            if (this.enabled) rec.start()
          } catch {
            /* already started */
          }
        }, 150)
      } else this.onActive(false)
    }
    this.rec = rec
    try {
      rec.start()
      this.onActive(true)
    } catch (err) {
      this.onError(String(err))
    }
  }

  stop() {
    this.enabled = false
    this.rec?.abort()
    this.rec = null
    this.onActive(false)
  }
}

/**
 * Is what the microphone heard just JARVIS's own voice coming back out of the
 * speakers? True when most of its words are among the words he just said.
 */
export function isEcho(heard: string, said: string): boolean {
  const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean)
  const h = words(heard)
  if (!h.length) return true
  const spoken = new Set(words(said))
  const overlap = h.filter((w) => spoken.has(w)).length
  return overlap / h.length >= 0.7
}
