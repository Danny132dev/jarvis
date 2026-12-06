import { useEffect, useRef, useState } from 'react'
import { BRIDGE_HTTP_URL } from '../config'
import { usingBridge } from './brain'

/**
 * Dashboard data, stored on the computer that runs JARVIS.
 *
 * The bridge keeps one JSON file per key (see DATA_DIR in bridge/server.mjs),
 * so your chat, tasks, notes and profile are the same on every device. Each
 * browser also keeps a copy in localStorage, which makes the page instant to
 * open and keeps it usable for a moment if the host drops off; the host's copy
 * wins whenever it is reachable.
 *
 * Writes go up a moment after you stop typing; other devices' changes come
 * down when this tab regains focus and every few seconds. Last write wins,
 * which is the right trade for one person on several screens.
 */

export type SyncKey = 'profile' | 'chat' | 'tasks' | 'notes' | 'speakReplies'

const LOCAL = (key: SyncKey) => `jarvis.${key}`
const WRITE_DELAY_MS = 500
const POLL_MS = 8000
/** Ignore the host's copy of a key just edited here, so a poll that raced the
 *  write doesn't snap the text back under your cursor. */
const QUIET_MS = 3000

type Listener = (value: unknown) => void
const listeners = new Map<SyncKey, Set<Listener>>()
const lastEdit = new Map<SyncKey, number>()
const lastSeen = new Map<SyncKey, string>()

export type SyncState = 'local' | 'synced' | 'offline'
let state: SyncState = usingBridge ? 'offline' : 'local'
const stateListeners = new Set<(s: SyncState) => void>()
function setState(next: SyncState) {
  if (next === state) return
  state = next
  for (const fn of stateListeners) fn(state)
}

function readLocal<T>(key: SyncKey, fallback: T): T {
  try {
    const raw = localStorage.getItem(LOCAL(key))
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function writeLocal(key: SyncKey, value: unknown) {
  try {
    localStorage.setItem(LOCAL(key), JSON.stringify(value))
  } catch {
    // Full or unavailable. The host still has it.
  }
}

async function pull(): Promise<void> {
  if (!usingBridge) return
  try {
    const res = await fetch(`${BRIDGE_HTTP_URL}/store`, { cache: 'no-store', credentials: 'include' })
    if (!res.ok) throw new Error(String(res.status))
    const data = (await res.json()) as Partial<Record<SyncKey, unknown>>
    setState('synced')
    for (const [key, set] of listeners) {
      if (!(key in data)) {
        // The host has never seen this key: this device's copy becomes the
        // first one. That is also how data from before syncing moves across.
        const local = localStorage.getItem(LOCAL(key))
        if (local !== null) void push(key, JSON.parse(local))
        continue
      }
      if (Date.now() - (lastEdit.get(key) ?? 0) < QUIET_MS) continue
      const json = JSON.stringify(data[key])
      if (json === lastSeen.get(key)) continue
      lastSeen.set(key, json)
      writeLocal(key, data[key])
      for (const fn of set) fn(data[key])
    }
  } catch {
    setState('offline')
  }
}

async function push(key: SyncKey, value: unknown): Promise<void> {
  if (!usingBridge) return
  const json = JSON.stringify(value)
  try {
    const res = await fetch(`${BRIDGE_HTTP_URL}/store/${key}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: json,
    })
    if (!res.ok) throw new Error(String(res.status))
    lastSeen.set(key, json)
    setState('synced')
  } catch {
    setState('offline')
  }
}

let started = false
function start() {
  if (started || !usingBridge) return
  started = true
  void pull()
  setInterval(() => {
    if (document.visibilityState === 'visible') void pull()
  }, POLL_MS)
  window.addEventListener('focus', () => void pull())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void pull()
  })
}

export function watchSync(fn: (s: SyncState) => void): () => void {
  stateListeners.add(fn)
  fn(state)
  return () => stateListeners.delete(fn)
}

/** A piece of dashboard state that lives on the host and follows you between
 *  devices. Same shape as useState. */
export function useSynced<T>(key: SyncKey, initial: T) {
  const [value, setValue] = useState<T>(() => readLocal(key, initial))
  const fromHost = useRef(false)
  const first = useRef(true)
  const timer = useRef(0)

  useEffect(() => {
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    const fn: Listener = (v) => {
      fromHost.current = true
      setValue(v as T)
    }
    set.add(fn)
    start()
    return () => {
      set.delete(fn)
    }
  }, [key])

  useEffect(() => {
    // Neither the value this device loaded from its own cache nor one that just
    // arrived from the host is an edit. Sending the first back would let a
    // stale device overwrite newer data on the host the moment it opened.
    if (first.current) {
      first.current = false
      return
    }
    if (fromHost.current) {
      fromHost.current = false
      return
    }
    writeLocal(key, value)
    lastEdit.set(key, Date.now())
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void push(key, value), WRITE_DELAY_MS)
  }, [key, value])

  return [value, setValue] as const
}
