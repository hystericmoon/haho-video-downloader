// History store: pure list helpers plus a small atomic JSON writer (no Electron imports).
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import type { HistoryEntry } from './types.ts'
import { fold } from './format.ts'

export const HISTORY_CAP = 2000

// Newest first. Drops the oldest entries over the cap.
export function addEntry(list: HistoryEntry[], e: HistoryEntry, cap = HISTORY_CAP): HistoryEntry[] {
  return [e, ...list.filter((x) => x.id !== e.id)].slice(0, cap)
}

export function removeEntry(list: HistoryEntry[], id: string): HistoryEntry[] {
  return list.filter((x) => x.id !== id)
}

export function searchHistory<T extends HistoryEntry>(list: T[], q: string): T[] {
  const t = fold(q.trim())
  if (!t) return list
  return list.filter((e) => [e.title, e.site, e.domain, e.url].some((f) => fold(f).includes(t)))
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function normalizeEntry(x: unknown): HistoryEntry | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const id = str(o.id)
  if (!id) return null
  const status = o.status === 'error' || o.status === 'cancelled' ? o.status : 'done'
  const e: HistoryEntry = { id, title: str(o.title), url: str(o.url), site: str(o.site), domain: str(o.domain), thumbnail: str(o.thumbnail), path: str(o.path), size: num(o.size), date: num(o.date), quality: str(o.quality), status }
  if (typeof o.count === 'number' && o.count > 0) e.count = Math.round(o.count)
  if (typeof o.message === 'string' && o.message) e.message = o.message
  return e
}

export function parseHistory(text: string): HistoryEntry[] {
  try {
    const j = JSON.parse(text)
    return (Array.isArray(j) ? j : []).map(normalizeEntry).filter((e): e is HistoryEntry => e !== null).slice(0, HISTORY_CAP)
  } catch { return [] }
}

// Writes to a temp file first, then renames it over the real one, so a crash never leaves half a file.
export function writeJsonAtomic(path: string, data: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(data))
    renameSync(tmp, path)
  } catch (err) {
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    throw err
  }
}

export function loadHistory(path: string): HistoryEntry[] {
  try { return parseHistory(readFileSync(path, 'utf8')) } catch { return [] }
}
