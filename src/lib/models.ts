/**
 * The models JARVIS can run on, and which one is selected.
 *
 * The choice is the user's and it persists in localStorage, so the dashboard
 * and the voice HUD agree on it and a reload keeps it. The bridge is told on
 * connect (as a query parameter) and again whenever it changes, and swaps the
 * model on the live agent session — the conversation carries on, only the
 * brain behind the next answer changes.
 *
 * Keep the ids in step with MODEL_CHOICES in bridge/server.mjs: the bridge
 * refuses any id it does not recognise.
 */

export type ModelInfo = {
  id: string
  name: string
  family: 'Fable' | 'Opus' | 'Sonnet' | 'Haiku'
  blurb: string
  /** USD per million tokens, input / output. */
  price: [number, number]
  /** Whether `speed: 'fast'` is available on the direct path. */
  fast: 'ga' | 'beta' | false
}

export const MODELS: ModelInfo[] = [
  {
    id: 'claude-fable-5-2',
    name: 'Fable 5.2',
    family: 'Fable',
    blurb: 'Most capable. Deep reasoning and long tasks; slower and pricier.',
    price: [8, 40],
    fast: 'ga',
  },
  {
    id: 'claude-opus-5-5',
    name: 'Opus 5.5',
    family: 'Opus',
    blurb: 'The default. Excellent all-rounder with strong tool use.',
    price: [4, 20],
    fast: 'ga',
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Sonnet 5.5',
    family: 'Sonnet',
    blurb: 'Fast and capable. Good for snappy everyday conversation.',
    price: [2, 10],
    fast: false,
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Haiku 5.5',
    family: 'Haiku',
    blurb: 'Quickest and cheapest. Best for simple questions.',
    price: [0.1, 0.5],
    fast: false,
  },
  {
    id: 'claude-fable-5-1',
    name: 'Fable 5.1',
    family: 'Fable',
    blurb: 'Previous Fable.',
    price: [10, 50],
    fast: false,
  },
  {
    id: 'claude-opus-5',
    name: 'Opus 5',
    family: 'Opus',
    blurb: 'Previous Opus.',
    price: [5, 25],
    fast: 'beta',
  },
  {
    id: 'claude-sonnet-5',
    name: 'Sonnet 5',
    family: 'Sonnet',
    blurb: 'Previous Sonnet.',
    price: [2, 10],
    fast: false,
  },
]

export const DEFAULT_MODEL = 'claude-opus-5-5'

const KEY = 'jarvis.model'

export function modelInfo(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id)
}

function load(): string {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && modelInfo(saved)) return saved
  } catch {
    // Storage can be unavailable (private mode, sandboxed frame). Not fatal.
  }
  return DEFAULT_MODEL
}

let current = load()
const listeners = new Set<(id: string) => void>()

export function currentModel(): string {
  return current
}

/** Select a model. Returns false for an id that is not in the catalogue. */
export function chooseModel(id: string): boolean {
  if (!modelInfo(id)) return false
  if (id === current) return true
  current = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    // See load().
  }
  for (const fn of listeners) fn(id)
  return true
}

export function onModelChange(fn: (id: string) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// Another tab (the HUD, say) changing the model should show up here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue && modelInfo(e.newValue) && e.newValue !== current) {
      current = e.newValue
      for (const fn of listeners) fn(current)
    }
  })
}
