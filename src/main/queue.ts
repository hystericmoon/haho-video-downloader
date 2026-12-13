import { formatRate } from './format.ts'

// Pure queue helper: which waiting jobs should start now.
export function pickToStart(states: string[], max: number): number[] {
  const running = states.filter((s) => s === 'running').length
  const free = Math.max(0, max - running)
  const out: number[] = []
  states.forEach((s, i) => { if (s === 'waiting' && out.length < free) out.push(i) })
  return out
}

export function clampParallel(n: unknown, d = 3, max = 10): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : d
  return Math.min(max, Math.max(1, v))
}

// ---- batches: each chosen video is its own download ----
export type ItemState = 'waiting' | 'running' | 'paused' | 'done' | 'error' | 'cancelled'
export type ItemCmd = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove'

// What a command does to an item in a given state. null = the command does not apply.
// 'removed' means the item leaves the batch.
export function itemNext(s: ItemState, cmd: ItemCmd): ItemState | 'removed' | null {
  switch (cmd) {
    case 'pause': return s === 'waiting' || s === 'running' ? 'paused' : null
    case 'resume': return s === 'paused' ? 'waiting' : null
    case 'retry': return s === 'error' || s === 'cancelled' ? 'waiting' : null
    case 'cancel': return s === 'waiting' || s === 'running' || s === 'paused' ? 'cancelled' : null
    case 'remove': return 'removed'
  }
}

export type BatchState = 'waiting' | 'running' | 'paused' | 'done' | 'error' | 'cancelled'

// The state of the whole batch. null when it has no items left.
export function groupState(states: ItemState[]): BatchState | null {
  if (!states.length) return null
  if (states.includes('running')) return 'running'
  if (states.includes('waiting')) return 'waiting'
  if (states.includes('paused')) return 'paused'
  if (states.includes('done')) return 'done'
  return states.includes('error') ? 'error' : 'cancelled'
}

export const isBatchActive = (s: BatchState | string) => s === 'waiting' || s === 'running' || s === 'paused'

// Row order in an open batch: running, paused, waiting, failed or cancelled, done last. Ties keep list order.
const RANK: Record<ItemState, number> = { running: 0, paused: 1, waiting: 2, error: 3, cancelled: 3, done: 4 }
export function sortRows<T extends { index: number; status: ItemState }>(items: T[]): T[] {
  return [...items].sort((a, b) => RANK[a.status] - RANK[b.status] || a.index - b.index)
}

const UNITS: Record<string, number> = { b: 1, kib: 1024, mib: 1048576, gib: 1073741824, kb: 1e3, mb: 1e6, gb: 1e9 }
// "1.50MiB/s" -> bytes per second. 0 when unknown.
export function parseSpeed(s: string): number {
  const m = /^\s*([\d.]+)\s*([kmg]?i?b)\/s\s*$/i.exec(s || '')
  const n = m ? parseFloat(m[1]) * (UNITS[m[2].toLowerCase()] ?? 0) : 0
  return Number.isFinite(n) ? n : 0
}
export function formatSpeed(bps: number): string {
  return formatRate(bps)
}
// "01:02:03" or "00:12" -> seconds. null when unknown.
export function parseEta(s: string): number | null {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*$/.exec(s || '')
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}

export interface BatchSummary {
  total: number; done: number; running: number; waiting: number; paused: number; failed: number; cancelled: number
  percent: number // weighted by item progress; failed and cancelled videos are left out
  speed: number // bytes per second of the running videos together
  etaSec: number | null // only when nothing is waiting and a running video knows its time
}

export function summarize(items: { status: ItemState; percent: number; speed?: string; eta?: string }[]): BatchSummary {
  const c = (s: ItemState) => items.filter((i) => i.status === s).length
  const live = items.filter((i) => i.status !== 'error' && i.status !== 'cancelled')
  const sum = live.reduce((t, i) => t + (i.status === 'done' ? 100 : Math.min(100, Math.max(0, i.percent || 0))), 0)
  const running = items.filter((i) => i.status === 'running')
  const etas = running.map((i) => parseEta(i.eta ?? '')).filter((n): n is number => n !== null)
  const waiting = c('waiting')
  return {
    total: items.length, done: c('done'), running: running.length, waiting, paused: c('paused'), failed: c('error'), cancelled: c('cancelled'),
    percent: live.length ? sum / live.length : 0,
    speed: running.reduce((t, i) => t + parseSpeed(i.speed ?? ''), 0),
    etaSec: !waiting && etas.length ? Math.max(...etas) : null
  }
}

// "3 of 20 done · 2 downloading · 1 failed". Only parts that are not zero, "done" always.
export function summaryText(s: BatchSummary): string {
  const parts = [`${s.done} of ${s.total} done`]
  if (s.running) parts.push(`${s.running} downloading`)
  if (s.paused) parts.push(`${s.paused} paused`)
  if (s.waiting) parts.push(`${s.waiting} waiting`)
  if (s.failed) parts.push(`${s.failed} failed`)
  if (s.cancelled) parts.push(`${s.cancelled} cancelled`)
  return parts.join(' · ')
}

// ---- queue order ----
// The list on screen shows the newest card on top and the oldest at the bottom, and waiting downloads start oldest first.
// So the start order is the list from the bottom up: the waiting card nearest the bottom starts first.
export const startOrder = (listTopFirst: string[]): string[] => [...listTopFirst].reverse()

// The order the user chose (ids, first to start first). Ids that are listed come first in that order,
// the others follow in their old order.
export function applyOrder(current: string[], wanted: string[]): string[] {
  const have = new Set(current)
  const seen = new Set<string>()
  const first = wanted.filter((id) => have.has(id) && !seen.has(id) && !!seen.add(id))
  return [...first, ...current.filter((id) => !seen.has(id))]
}

// Moves one id by `delta` places inside the ids that can move. Others stay where they are.
// Returns the new order, or null when the id cannot move that way.
export function moveWithin(order: string[], id: string, delta: number, canMove: (id: string) => boolean): string[] | null {
  const slots = order.map((x, i) => (canMove(x) ? i : -1)).filter((i) => i >= 0)
  const from = slots.findIndex((i) => order[i] === id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= slots.length) return null
  const movable = slots.map((i) => order[i])
  movable.splice(to, 0, movable.splice(from, 1)[0])
  const out = [...order]
  slots.forEach((i, k) => { out[i] = movable[k] })
  return out
}

// After a free drag: cards that cannot move go back to their own places, the others fill the rest in the dragged order.
export function settleOrder(order: string[], original: string[], canMove: (id: string) => boolean): string[] {
  const movable = order.filter(canMove)
  let k = 0
  return original.map((id) => (canMove(id) ? movable[k++] : id))
}
