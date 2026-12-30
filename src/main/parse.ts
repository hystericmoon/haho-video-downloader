// Pure helpers: no Electron imports, so they can be tested from plain node.
import type { Browser, Fix } from './types.ts'

export type ParsedLine =
  | { kind: 'progress'; percent: number; speed: string; eta: string }
  | { kind: 'meta'; title: string; thumbnail: string; filename: string; site: string; domain: string; index: number }
  | { kind: 'file'; path: string }
  | { kind: 'item'; pos: number; total: number }
  | null

export function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s.trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export function parseLine(line: string): ParsedLine {
  const l = line.trim()
  if (l.startsWith('VDPROG|')) {
    const [, pct, speed, eta] = l.split('|')
    const percent = parseFloat((pct ?? '').replace('%', ''))
    if (Number.isNaN(percent)) return null
    const clean = (v?: string) => (v && !/unknown|^na$/i.test(v.trim()) ? v.trim() : '')
    return { kind: 'progress', percent: Math.min(100, Math.max(0, percent)), speed: clean(speed), eta: clean(eta) }
  }
  if (l.startsWith('VDMETA ')) {
    try {
      const j = JSON.parse(l.slice(7))
      return {
        kind: 'meta', title: String(j.title ?? ''), thumbnail: String(j.thumbnail ?? ''), filename: String(j.filename ?? ''),
        site: String(j.extractor_key ?? ''), domain: String(j.webpage_url_domain ?? '').replace(/^www\./, ''),
        index: typeof j.playlist_index === 'number' ? j.playlist_index : Number(j.playlist_index) || 0
      }
    } catch {
      return null
    }
  }
  if (l.startsWith('VDFILE ')) {
    const v = l.slice(7)
    if (!v.startsWith('"')) return { kind: 'file', path: v }
    try { return { kind: 'file', path: String(JSON.parse(v)) } } catch { return null }
  }
  const m = /^\[download\] Downloading item (\d+) of (\d+)/.exec(l)
  if (m) return { kind: 'item', pos: Number(m[1]), total: Number(m[2]) }
  return null
}

// Picks out the id from an error line like "ERROR: [youtube] abc123: Video unavailable".
export function errorLineId(line: string): string {
  const m = /^ERROR: \[[^\]]+\] ([^:\s]+):/.exec(line.trim())
  return m ? m[1] : ''
}

export const BROWSER_NAMES: Record<string, string> = { safari: 'Safari', chrome: 'Chrome', firefox: 'Firefox', brave: 'Brave', edge: 'Edge' }
export const FULL_DISK_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'

// When yt-dlp cannot read the browser cookies, say what to do. Only looks at the error text, never at cookie contents.
export function cookieProblem(stderr: string, browser: Browser | undefined): { message: string; fix: Fix } | null {
  if (!browser || browser === 'off') return null
  const s = stderr.toLowerCase()
  const name = BROWSER_NAMES[browser] ?? 'the browser'
  if (browser === 'safari' && /operation not permitted|permission(error| denied)|binarycookies/.test(s))
    return { message: 'Safari needs Full Disk Access. Open System Settings, Privacy and Security, Full Disk Access, and turn on Haho Video Downloader.', fix: 'fulldisk' }
  if (/could not find .* cookies database|cookies database .*not found|no such file or directory.*cookies/.test(s))
    return { message: `Could not find ${name}. Pick another browser in Settings.`, fix: '' }
  // Windows only: the browser locks its cookie file, or encrypts it so that no other app can read it.
  if (/could not copy .*cookie database|dpapi/.test(s))
    return { message: `Windows does not let this app read ${name} sign-in. In Settings, pick Firefox or turn off Browser sign-in.`, fix: '' }
  if (/keychain|safe storage|decrypt/.test(s))
    return { message: `${name} asked for your Keychain. Allow it for Haho Video Downloader, then try again.`, fix: '' }
  if (/cookies/.test(s) && /(could not|couldn't|cannot|can't|failed|unable|error)/.test(s) && !/sign in|log in|login|private/.test(s))
    return { message: `Could not read ${name} sign-in. Check Browser sign-in in Settings.`, fix: '' }
  return null
}

export function friendlyError(stderr: string, browser?: Browser): string {
  const c = cookieProblem(stderr, browser)
  if (c) return c.message
  const s = stderr.toLowerCase()
  // YouTube playlists. Checked first: these texts also match the video and connection rules below.
  if (/playlist type is unviewable/.test(s)) return 'YouTube does not let apps open this kind of playlist. Use the link of one video.'
  if (/playlist does not exist/.test(s)) return 'This playlist was not found. It can be private or deleted.'
  // YouTube answers 400 when the playlist id is cut off or mistyped.
  if (/\[youtube:tab\][^\n]*http error 400/.test(s)) return 'This playlist link is wrong or not complete. Copy the full link and try again.'
  if (/private video|private|sign in|log in|login|members-only|age.restrict|confirm your age|cookies/.test(s)) {
    if (browser && browser !== 'off') return `This post needs a sign-in. Make sure you are signed in on ${BROWSER_NAMES[browser] ?? 'that browser'}.`
    return 'This post needs a sign-in. Turn on browser sign-in in Settings.'
  }
  if (/unavailable|removed|not available|does not exist|404/.test(s)) return 'This video is not available anymore.'
  if (/unable to download|getaddrinfo|network|timed out|connection|resolve host/.test(s)) return 'The connection failed. Check your internet and try again.'
  if (/ffmpeg/.test(s)) return 'The video could not be converted. Try another quality.'
  if (/no space|permission denied|read-only/.test(s)) return 'The file could not be saved to this folder. Choose another folder.'
  return 'This link didn’t work. Check it and try again.'
}

// The button that goes with an error, if any.
export function errorFix(stderr: string, browser: Browser | undefined): Fix {
  return cookieProblem(stderr, browser)?.fix ?? ''
}
