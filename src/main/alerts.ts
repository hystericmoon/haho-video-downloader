// Pure helpers for alerts, Dock/taskbar progress, the disk-space warning and safe "play" paths. No Electron imports.
import { formatBytes } from './format.ts'

// ---- Dock / taskbar progress ----
export interface ActiveSlot { state: string; percent: number }
export interface DockPlan {
  progress: number // 0 to 1, or -1 to clear the bar
  mode: 'none' | 'normal' | 'paused' | 'error'
  badge: number // Mac: number of active downloads, 0 clears it
}

// Active downloads are the ones running, waiting or paused. Progress is the average of their percents.
export function dockPlan(slots: ActiveSlot[], opts: { errorFlash?: boolean; platform?: string } = {}): DockPlan {
  const active = slots.filter((s) => s.state === 'running' || s.state === 'waiting' || s.state === 'paused')
  const win = (opts.platform ?? process.platform) === 'win32'
  if (!active.length) return opts.errorFlash && win ? { progress: 1, mode: 'error', badge: 0 } : { progress: -1, mode: 'none', badge: 0 }
  const sum = active.reduce((t, s) => t + Math.min(100, Math.max(0, Number.isFinite(s.percent) ? s.percent : 0)), 0)
  const allPaused = active.every((s) => s.state === 'paused')
  return { progress: sum / active.length / 100, mode: opts.errorFlash && win ? 'error' : allPaused ? 'paused' : 'normal', badge: active.length }
}

// ---- notifications ----
export interface NotifyInput {
  enabled: boolean; focused: boolean
  state: 'done' | 'error' | 'cancelled'
  batch: boolean; title: string; done: number; total: number
}
// What to show when a download or batch ends. null = show nothing.
export function notifyDecision(i: NotifyInput): { title: string; body: string } | null {
  if (!i.enabled || i.focused || i.state === 'cancelled') return null
  const name = i.title || 'Video'
  if (i.state === 'error') return { title: 'Download failed', body: name }
  if (i.batch) return { title: 'Batch finished', body: `${name}\n${i.done} of ${i.total} done` }
  return { title: 'Download finished', body: name }
}

// ---- disk space ----
export const DISK_MARGIN = 500e6
export const DISK_LOW = 1e9
export interface DiskDecision { warn: boolean; message: string }
// free: bytes free on the save folder's disk (negative or NaN = unknown). needed: estimated size in bytes, or null if unknown.
export function diskDecision(free: number, needed: number | null): DiskDecision {
  if (!Number.isFinite(free) || free < 0) return { warn: false, message: '' }
  const known = typeof needed === 'number' && Number.isFinite(needed) && needed > 0
  const warn = known ? free < needed + DISK_MARGIN : free < DISK_LOW
  if (!warn) return { warn: false, message: '' }
  return { warn: true, message: `Only ${formatBytes(free)} free on this disk. ${known ? `This download needs about ${formatBytes(needed)}.` : 'This download may not fit.'}` }
}
