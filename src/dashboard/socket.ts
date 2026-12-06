import { BRIDGE_HTTP_URL, BRIDGE_WS_URL } from '../config'
import type { Blade, Panel } from '../store'

/**
 * The dashboard's line to the bridge.
 *
 * One socket is one conversation: the bridge keeps a Claude Agent SDK session
 * per connection, so the whole exchange lives server-side. Every question
 * carries an id and the bridge echoes it on each frame, which is how the tail
 * of an interrupted answer is told apart from the start of the next one.
 */

export type TurnHandlers = {
  onText: (delta: string) => void
  onTool: (name: string) => void
  onDone: (text: string, costUsd: number | null) => void
  onError: (message: string) => void
}

type Frame = {
  type?: string
  ask?: string | null
  delta?: string
  name?: string
  text?: string
  message?: string
  costUsd?: number | null
  panel?: Panel
  blade?: Blade
  servers?: Array<string | { name?: string }>
  id?: string
}

export type Link = 'connecting' | 'open' | 'lost'

export const apiUrl = (path: string) => `${BRIDGE_HTTP_URL.replace(/\/+$/, '')}${path}`

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), { credentials: 'include', ...init })
  if (res.status === 401) {
    location.href = '/login'
    throw new Error('Signed out')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`)
  return body as T
}

let seq = 0
const newId = () => `d${Date.now().toString(36)}${++seq}`

export class JarvisSocket {
  private ws: WebSocket | null = null
  private turn: { id: string; handlers: TurnHandlers } | null = null
  private retry = 0
  private timer = 0
  onLink: (state: Link) => void = () => {}
  onPanel: (panel: Panel) => void = () => {}
  onBlade: (blade: Blade) => void = () => {}
  onServers: (servers: string[]) => void = () => {}

  connect(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) {
      const ws = this.ws
      if (ws.readyState === WebSocket.OPEN) return Promise.resolve(ws)
      return new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(ws), { once: true })
        ws.addEventListener('close', () => reject(new Error('Could not reach JARVIS.')), { once: true })
      })
    }
    this.onLink('connecting')
    const base = BRIDGE_WS_URL.replace(/\/+$/, '')
    const ws = new WebSocket(`${base}/ws?client=dashboard`)
    this.ws = ws
    ws.onmessage = (e) => this.dispatch(e)
    ws.onopen = () => {
      this.retry = 0
      this.onLink('open')
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.onLink('lost')
      if (this.turn) {
        this.turn.handlers.onError('The connection dropped mid-answer.')
        this.turn = null
      }
      clearTimeout(this.timer)
      const delay = Math.min(15_000, 500 * 2 ** this.retry++)
      this.timer = window.setTimeout(() => void this.connect().catch(() => {}), delay)
    }
    return new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve(ws), { once: true })
      ws.addEventListener('close', () => reject(new Error('Could not reach JARVIS.')), { once: true })
    })
  }

  private dispatch(e: MessageEvent) {
    let f: Frame
    try {
      f = JSON.parse(e.data as string)
    } catch {
      return
    }
    if (f.type === 'ready') {
      this.onServers((f.servers ?? []).map((s) => (typeof s === 'string' ? s : (s.name ?? ''))).filter(Boolean))
      return
    }
    if (f.type === 'panel' && f.panel) return this.onPanel(f.panel)
    if (f.type === 'blade' && f.blade) return this.onBlade(f.blade)
    if (f.type === 'capture' && f.id) {
      // The dashboard has no camera; answer so the turn doesn't hang.
      this.ws?.send(JSON.stringify({ type: 'reply', id: f.id, error: 'The dashboard has no camera.' }))
      return
    }
    const turn = this.turn
    if (!turn || (f.ask && f.ask !== turn.id)) return
    switch (f.type) {
      case 'text':
        turn.handlers.onText(f.delta ?? '')
        break
      case 'tool':
        if (f.name) turn.handlers.onTool(prettyTool(f.name))
        break
      case 'done':
        this.turn = null
        turn.handlers.onDone(f.text ?? '', f.costUsd ?? null)
        break
      case 'error':
        this.turn = null
        turn.handlers.onError(f.message ?? 'Something went wrong.')
        break
    }
  }

  /** Ask a question. Anything still being answered is interrupted first. */
  async ask(text: string, handlers: TurnHandlers): Promise<void> {
    if (this.turn) this.interrupt()
    const id = newId()
    this.turn = { id, handlers }
    try {
      const ws = await this.connect()
      if (this.turn?.id !== id) return
      ws.send(JSON.stringify({ type: 'ask', text, id }))
    } catch (err) {
      if (this.turn?.id === id) this.turn = null
      handlers.onError(err instanceof Error ? err.message : String(err))
    }
  }

  /** Stop the answer in flight. Whatever was already said stays said. */
  interrupt() {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'interrupt' }))
    this.turn = null
  }

  get busy() {
    return this.turn !== null
  }
}

export function prettyTool(raw: string): string {
  if (!raw.startsWith('mcp__')) return raw
  const [, server, ...rest] = raw.split('__')
  return `${server.replace(/^jarvis_?/, '') || 'jarvis'} · ${rest.join(' ').replace(/_/g, ' ')}`
}
