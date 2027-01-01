// Pure yt-dlp argument builders. No Electron imports, so they can be tested from plain node.
import type { AudioFormat, Browser, FileOptions, Quality, SpeedLimit, SubMode, VideoFormat } from './types.ts'
import { TV_FORMAT, TV_SORT } from './tv.ts'
import { cleanName, cleanNameArgs, FILE_NAME } from './cleanname.ts'

export const QUALITIES: Quality[] = ['best', '4k', '1080', '720', 'tv', 'audio']
export const VIDEO_FORMATS: VideoFormat[] = ['mp4', 'mkv']
export const AUDIO_FORMATS: AudioFormat[] = ['mp3', 'm4a', 'flac']
export const SUB_MODES: SubMode[] = ['off', 'file', 'embed']

export const DEFAULT_OPTIONS: FileOptions = {
  quality: 'best', videoFormat: 'mp4', audioFormat: 'mp3', subs: 'off', subLangs: 'en',
  extras: false, sponsor: false, from: '', to: '', liveFromStart: false
}

// ---- time fields ----
// Accepts mm:ss (minutes 0-999) or hh:mm:ss. Returns seconds, or null when the text is not valid.
export function parseTime(s: string): number | null {
  const t = s.trim()
  let m = /^(\d{1,3}):([0-5]?\d)$/.exec(t)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  m = /^(\d{1,2}):([0-5]?\d):([0-5]?\d)$/.exec(t)
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  return null
}

export type CutCheck = { ok: true; section: string | null } | { ok: false; error: string }

export function validateCut(from: string, to: string): CutCheck {
  const f = from.trim(), t = to.trim()
  if (!f && !t) return { ok: true, section: null }
  const fs = f ? parseTime(f) : 0
  const ts = t ? parseTime(t) : null
  if (fs === null || (t && ts === null)) return { ok: false, error: 'Use mm:ss or hh:mm:ss, like 1:30.' }
  if (ts !== null && ts <= fs) return { ok: false, error: 'The end time must be after the start time.' }
  return { ok: true, section: `*${f || '0:00'}-${t || 'inf'}` }
}

// ---- other helpers ----
export function normalizeLangs(s: unknown): string {
  if (typeof s !== 'string') return 'en'
  const v = s.replace(/\s+/g, '').replace(/[^A-Za-z0-9_,.*-]/g, '').slice(0, 80)
  if (!v) return 'en'
  return v.toLowerCase() === 'all' ? 'all' : v
}

const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d)

export function normalizeOptions(x: unknown): FileOptions {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 12) : '')
  return {
    quality: pick(o.quality, QUALITIES, 'best'),
    videoFormat: pick(o.videoFormat, VIDEO_FORMATS, 'mp4'),
    audioFormat: pick(o.audioFormat, AUDIO_FORMATS, 'mp3'),
    subs: pick(o.subs, SUB_MODES, 'off'),
    subLangs: normalizeLangs(o.subLangs),
    extras: o.extras === true,
    sponsor: o.sponsor === true,
    from: str(o.from),
    to: str(o.to),
    liveFromStart: o.liveFromStart === true
  }
}

// ---- sign-in and speed ----
export const BROWSERS: Browser[] = ['off', 'safari', 'chrome', 'firefox', 'brave', 'edge']
export const SPEED_LIMITS: SpeedLimit[] = [0, 1, 5, 10, 50]
export const normalizeBrowser = (v: unknown): Browser => pick(v, BROWSERS, 'off')
export function normalizeSpeed(v: unknown): SpeedLimit {
  return typeof v === 'number' && (SPEED_LIMITS as number[]).includes(v) ? (v as SpeedLimit) : 0
}
// Reads cookies from the chosen browser. Only the browser name is passed on, never cookie contents.
export function cookiesArgs(browser: Browser | undefined): string[] {
  const b = normalizeBrowser(browser)
  return b === 'off' ? [] : ['--cookies-from-browser', b]
}
export function speedArgs(mb: number | undefined): string[] {
  const n = normalizeSpeed(mb)
  return n > 0 ? ['--limit-rate', `${n}M`] : []
}

export function isYouTubeUrl(url: string): boolean {
  try {
    const h = new URL(url.trim()).hostname.toLowerCase()
    return h === 'youtu.be' || h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtube-nocookie.com'
  } catch { return false }
}

// Folder name for a playlist. Safe on disk and safe inside a yt-dlp output template.
export function safeFolderName(title: string): string {
  let v = title.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim()
  v = v.replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 80).trim()
  return avoidReserved(v || 'Playlist')
}
// The folder of a batch: a short name with plain letters.
export const batchFolderName = (title: string, tv = false): string => avoidReserved(cleanName(title, 'Playlist', 80, tv))
// Windows cannot use these names, with or without an extension. Adding "_" is harmless on Mac.
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
export function avoidReserved(name: string): string {
  return RESERVED.test(name.split('.')[0].trimEnd()) ? name + '_' : name
}
const escTemplate = (s: string) => s.replace(/%/g, '%%')

const SITE_NAMES: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/, 'YouTube'],
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, 'Facebook'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)(x\.com|twitter\.com)$/, 'X'],
  [/(^|\.)vimeo\.com$/, 'Vimeo'],
  [/(^|\.)dailymotion\.com$/, 'Dailymotion'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
  [/(^|\.)twitch\.tv$/, 'Twitch'],
  [/(^|\.)soundcloud\.com$/, 'SoundCloud'],
]

// Folder name for the site a link comes from, such as "YouTube" or "Instagram".
export function siteFolderName(url: string): string {
  let host = ''
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, '') } catch { return 'Other' }
  for (const [re, name] of SITE_NAMES) if (re.test(host)) return name
  const parts = host.split('.').filter(Boolean)
  const main = parts.length >= 2 ? parts[parts.length - 2] : parts[0]
  if (!main) return 'Other'
  return safeFolderName(main.charAt(0).toUpperCase() + main.slice(1))
}

// The file type the download ends with. Old TV is always MP4.
export const containerOf = (o: FileOptions): string => (o.quality === 'audio' ? o.audioFormat : o.quality === 'tv' ? 'mp4' : o.videoFormat)

export function formatSelector(o: FileOptions): string {
  if (o.quality === 'tv') return TV_FORMAT
  if (o.quality === 'audio') return o.audioFormat === 'm4a' ? 'bestaudio[ext=m4a]/bestaudio/best' : 'bestaudio/best'
  const cap = o.quality === 'best' ? 0 : o.quality === '4k' ? 2160 : Number(o.quality)
  const h = cap ? `[height<=${cap}]` : ''
  if (o.videoFormat === 'mp4') {
    // Prefer h264 + m4a so the file plays everywhere. Only when the cap is 1080p or lower:
    // h264 stops at 1080p, so for Best and 4K it would block the higher qualities.
    const v = cap && cap <= 1080 ? `bv*[vcodec^=avc1]${h}+ba[ext=m4a]/` : ''
    return `${v}bv*${h}+ba[ext=m4a]/bv*${h}+ba/b${h}/b`
  }
  return `bv*${h}+ba/b${h}/b`
}

export interface ArgInput {
  url: string
  options: FileOptions
  folder: string
  ffmpeg: string
  nodePath?: string
  jsRuntimeSupported?: boolean
  // One video of a batch. `url` is then the video itself. With viaPlaylist the url is the list and only this position is taken.
  batch?: { title: string; index: number; siteUrl: string; viaPlaylist?: boolean }
  resume?: boolean
  browser?: Browser
  speedLimit?: number
  live?: { wait?: boolean }
}

// Extra flags for live and upcoming streams.
export function liveArgs(url: string, fromStart: boolean, wait: boolean): string[] {
  const out: string[] = []
  if (fromStart && isYouTubeUrl(url)) out.push('--live-from-start')
  if (wait) out.push('--wait-for-video', '60')
  return out
}

export const SPONSOR_CATEGORIES = 'sponsor,selfpromo,interaction'

export function buildArgs(a: ArgInput): string[] {
  const o = a.options
  const audio = o.quality === 'audio'
  const args = ['--ignore-config', '--newline', '--no-colors', '--no-simulate', '--progress', '--ffmpeg-location', a.ffmpeg]
  if (a.nodePath && a.jsRuntimeSupported) args.push('--js-runtimes', `node:${a.nodePath}`)
  if (a.batch?.viaPlaylist) {
    args.push('--yes-playlist', '--playlist-items', String(a.batch.index))
  } else {
    args.push('--no-playlist')
  }
  if (a.resume) args.push('--continue')
  args.push(...cookiesArgs(a.browser), ...speedArgs(a.speedLimit))
  if (a.live) args.push(...liveArgs(a.url, o.liveFromStart, a.live.wait === true))

  args.push('-f', formatSelector(o))
  if (o.quality === 'tv') args.push('-S', TV_SORT)
  if (audio) {
    args.push('-x', '--audio-format', o.audioFormat, '--audio-quality', '0')
  } else {
    args.push('--merge-output-format', containerOf(o), '--remux-video', containerOf(o))
  }

  if (o.subs === 'file' || (o.subs === 'embed' && !audio)) {
    const langs = normalizeLangs(o.subLangs)
    args.push('--sub-langs', langs)
    if (o.subs === 'file') args.push('--write-subs', '--convert-subs', 'srt')
    else args.push('--embed-subs')
    // Auto captions only on YouTube: on some other sites this flag makes yt-dlp find no subtitles at all.
    if (langs !== 'all' && isYouTubeUrl(a.url)) args.push('--write-auto-subs')
  }
  if (o.extras) {
    args.push('--embed-metadata', '--embed-chapters')
    // Embedding a cover in FLAC needs an extra Python library, so skip it there.
    if (!(audio && o.audioFormat === 'flac')) args.push('--embed-thumbnail')
  }
  if (o.sponsor && isYouTubeUrl(a.url)) args.push('--sponsorblock-remove', SPONSOR_CATEGORIES)
  const cut = validateCut(o.from, o.to)
  if (cut.ok && cut.section) args.push('--download-sections', cut.section, '--force-keyframes-at-cuts')

  // Old TV has its own site folder, so it never meets (and replaces) a file of the same video in another quality.
  const tv = o.quality === 'tv'
  const base = `${a.folder.replace(/[\\/]+$/, '')}/${escTemplate(siteFolderName(a.batch?.siteUrl ?? a.url) + (tv ? ' TV' : ''))}`
  const name = `${FILE_NAME}.%(ext)s`
  const out = a.batch
    ? `${base}/${escTemplate(batchFolderName(a.batch.title, tv))}/${String(a.batch.index).padStart(3, '0')} - ${name}`
    : `${base}/${name}`
  args.push(
    ...cleanNameArgs(tv), '-o', out,
    '--progress-template', 'download:VDPROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '--print', 'before_dl:VDMETA %(.{title,thumbnail,filename,extractor_key,webpage_url_domain,playlist_index})j',
    // As JSON (plain ASCII): Windows drops Arabic letters and signs like the wide "|" from normal output.
    '--print', 'after_move:VDFILE %(filepath)j',
    '--', a.url
  )
  return args
}
