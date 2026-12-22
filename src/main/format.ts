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
  return `${(n / 1e9).toFixed(1)} GB`
}

export function qualityLabel(o: { quality: string; videoFormat: string; audioFormat: string }, live = false): string {
  if (live) return 'Live recording'
  if (o.quality === 'tv') return 'Old TV MP4'
  const q = o.quality === 'best' ? 'Best' : o.quality === '4k' ? '4K' : o.quality === 'audio' ? '' : `${o.quality}p`
  return o.quality === 'audio' ? `Audio ${o.audioFormat.toUpperCase()}` : `${q} ${o.videoFormat.toUpperCase()}`
}

// 1 -> "1st", 2 -> "2nd", 11 -> "11th".
export function ordinal(n: number): string {
  const t = n % 100, s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${s}`
}
// Place of a waiting download: "Next", "2nd in line".
export const placeLabel = (n: number): string => (n <= 1 ? 'Next' : `${ordinal(n)} in line`)

// Speed in plain units: "1.0 MB/s", "350 KB/s". Empty when unknown.
export function formatRate(bps: number): string {
  if (!(bps > 0)) return ''
  if (bps < 1e6) return `${Math.max(1, Math.round(bps / 1e3))} KB/s`
  if (bps < 1e9) return `${(bps / 1e6).toFixed(1)} MB/s`
  return `${(bps / 1e9).toFixed(1)} GB/s`
}

const RATE_UNITS: Record<string, number> = { b: 1, kib: 1024, mib: 1048576, gib: 1073741824, kb: 1e3, mb: 1e6, gb: 1e9 }
// A speed text from yt-dlp ("1.50MiB/s") in plain units ("1.6 MB/s"). Unknown text gives "".
export function displaySpeed(s: string): string {
  const m = /^\s*([\d.]+)\s*([kmg]?i?b)\/s\s*$/i.exec(s || '')
  const n = m ? parseFloat(m[1]) * (RATE_UNITS[m[2].toLowerCase()] ?? 0) : 0
  return formatRate(n)
}

// The folder of a file path, for either kind of separator.
export function dirOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i > 0 ? p.slice(0, i) : ''
}

// Accent- and case-insensitive text for searching.
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
