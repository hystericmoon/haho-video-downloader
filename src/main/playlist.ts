// Pure helpers for the "is this a playlist?" probe.
import { cookiesArgs } from './args.ts'
import { isHttpUrl } from './parse.ts'
import type { Browser, PlaylistItem, ProbeResult, SizeTable } from './types.ts'

export const PLAYLIST_CAP = 500

export function buildProbeArgs(url: string, nodePath?: string, jsRuntimeSupported?: boolean, browser?: Browser): string[] {
  const args = ['--ignore-config', '--flat-playlist', '-J', '--no-warnings', '--playlist-end', String(PLAYLIST_CAP)]
  if (nodePath && jsRuntimeSupported) args.push('--js-runtimes', `node:${nodePath}`)
  args.push(...cookiesArgs(browser))
  args.push('--', url)
  return args
}

type J = Record<string, any>

export function siteInfo(j: J, url: string): { site: string; domain: string } {
  let domain = typeof j.webpage_url_domain === 'string' ? j.webpage_url_domain : ''
  if (!domain) { try { domain = new URL(url).hostname } catch { /* ignore */ } }
  domain = domain.replace(/^www\./, '')
  const key = String(j.extractor_key ?? j.ie_key ?? '').replace(/Tab$|Playlist$|Channel$/, '')
  return { site: key, domain }
}

const thumbOf = (e: J): string => {
  if (typeof e.thumbnail === 'string') return e.thumbnail
  const t = Array.isArray(e.thumbnails) ? e.thumbnails.filter((x: J) => typeof x?.url === 'string') : []
  return t.length ? String(t[t.length - 1].url) : ''
}

// The address of one entry, so it can be downloaded on its own. Empty when it cannot be known.
export function entryUrl(e: J, domain: string): string {
  for (const u of [e.url, e.webpage_url]) if (typeof u === 'string' && isHttpUrl(u)) return u.trim()
  const id = String(e.id ?? '')
  if (id && /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(domain)) return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`
  return ''
}

// Live now, or scheduled for later. Empty for a normal video.
export function liveKind(j: J): '' | 'live' | 'upcoming' {
  if (j.is_live === true || j.live_status === 'is_live') return 'live'
  if (j.is_upcoming === true || j.live_status === 'is_upcoming') return 'upcoming'
  return ''
}

const bytesOf = (f: J): number => {
  for (const v of [f?.filesize, f?.filesize_approx]) if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  return 0
}

// Estimated size of each quality from the formats yt-dlp lists: best video up to the height plus best audio.
// A quality is left out when a size is not known.
export function estimateSizes(formats: unknown): SizeTable {
  const list: J[] = Array.isArray(formats) ? formats.filter((f) => f && typeof f === 'object') : []
  const none = (c: unknown) => c === 'none'
  const audioOnly = list.filter((f) => none(f.vcodec) && !none(f.acodec) && bytesOf(f) > 0)
  const bestAudio = audioOnly.reduce((m, f) => Math.max(m, bytesOf(f)), 0)
  const videos = list.filter((f) => !none(f.vcodec) && typeof f.height === 'number' && f.height > 0)
  const out: SizeTable = {}
  const forCap = (cap: number): number => {
    const ok = videos.filter((f) => f.height <= cap)
    if (!ok.length) return 0
    const top = Math.max(...ok.map((f) => f.height))
    // Among the tallest ones, the biggest with a known size.
    const pick = ok.filter((f) => f.height === top && bytesOf(f) > 0).sort((a, b) => bytesOf(b) - bytesOf(a))[0]
    if (!pick) return 0
    return none(pick.acodec) ? (bestAudio ? bytesOf(pick) + bestAudio : 0) : bytesOf(pick)
  }
  for (const [k, cap] of [['best', Infinity], ['4k', 2160], ['1080', 1080], ['720', 720]] as const) {
    const n = forCap(cap)
    if (n > 0) out[k] = n
  }
  if (bestAudio > 0) out.audio = bestAudio
  return out
}

// The tallest video format listed. null when unknown.
export function maxHeightOf(formats: unknown): number | null {
  const hs = (Array.isArray(formats) ? formats : []).filter((f: J) => f && f.vcodec !== 'none' && typeof f.height === 'number' && f.height > 0).map((f: J) => f.height as number)
  return hs.length ? Math.max(...hs) : null
}

const CAPS = { '4k': 2160, '1080': 1080, '720': 720 } as const
// Which quality pills the video cannot fill (its tallest picture is lower than the pill, with a little room for odd sizes),
// and the sizes worth showing: only on pills that work, and only on Best when every pill would say the same.
export function pillHints(sizes: SizeTable, maxHeight: number | null): { dim: ('4k' | '1080' | '720')[]; sizes: SizeTable } {
  const dim = (['4k', '1080', '720'] as const).filter((k) => maxHeight !== null && maxHeight < CAPS[k] * 0.95)
  const shown: SizeTable = {}
  for (const k of ['best', '4k', '1080', '720'] as const) if (!(dim as string[]).includes(k) && sizes[k]) shown[k] = sizes[k]
  const vals = Object.values(shown)
  if (vals.length > 1 && vals.every((v) => v === vals[0])) return { dim, sizes: shown.best ? { best: shown.best } : {} }
  return { dim, sizes: shown }
}

// Turns the JSON from `yt-dlp --flat-playlist -J` into a result for the app.
export function parseProbe(j: J, url: string): ProbeResult {
  const { site, domain } = siteInfo(j, url)
  if (j?._type !== 'playlist') {
    const live = liveKind(j ?? {})
    return { kind: 'video', title: String(j?.title ?? ''), thumbnail: thumbOf(j ?? {}), site, domain, duration: typeof j?.duration === 'number' ? j.duration : null, sizes: estimateSizes(j?.formats), maxHeight: maxHeightOf(j?.formats), ...(live ? { live } : {}) }
  }
  // A channel can return its tabs as nested lists. Flatten one level.
  const raw: J[] = Array.isArray(j.entries) ? j.entries : []
  const flat: (J | null)[] = []
  for (const e of raw) {
    if (e && e._type === 'playlist' && Array.isArray(e.entries)) flat.push(...e.entries)
    else flat.push(e)
  }
  const items: PlaylistItem[] = []
  flat.forEach((e, i) => {
    if (!e || typeof e !== 'object') return
    items.push({
      index: i + 1,
      id: String(e.id ?? ''),
      title: String(e.title ?? e.id ?? `Video ${i + 1}`),
      duration: typeof e.duration === 'number' ? e.duration : null,
      thumbnail: thumbOf(e),
      url: entryUrl(e, domain)
    })
  })
  return {
    kind: 'playlist', title: String(j.title ?? 'Playlist'), thumbnail: thumbOf(j) || items.find((x) => x.thumbnail)?.thumbnail || '',
    site, domain, items, capped: items.length >= PLAYLIST_CAP
  }
}

export function formatDuration(sec: number | null): string {
  if (sec === null || !isFinite(sec)) return ''
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`
}
