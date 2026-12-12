// Small pure formatters shared by the app and the tests.
export function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 MB'
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
  return `${(n / 1e9).toFixed(2)} GB`
}

export function qualityLabel(o: { quality: string; videoFormat: string; audioFormat: string }, live = false): string {
  if (live) return 'Live recording'
  const q = o.quality === 'best' ? 'Best' : o.quality === '4k' ? '4K' : o.quality === 'audio' ? '' : `${o.quality}p`
  return o.quality === 'audio' ? `Audio ${o.audioFormat.toUpperCase()}` : `${q} ${o.videoFormat.toUpperCase()}`
}
