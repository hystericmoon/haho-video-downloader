// yt-dlp tool selection and self-update. No Electron imports, so it can be tested from plain node.
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { isWin, ytdlpAsset, ytdlpCandidates, ytdlpInstallName } from './platform.ts'
import type { Platform } from './platform.ts'

export const RELEASE_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest'
export const ASSET_PREFIX = 'https://github.com/yt-dlp/yt-dlp/releases/download/'
export const BIN_ASSET = 'yt-dlp_macos'
export { ytdlpAsset }
export const SUMS_ASSET = 'SHA2-256SUMS'
export const DAY = 24 * 3600 * 1000

// ---- which tool to use ----
export function toolCandidates(userData: string, platform: Platform = process.platform, resourcesPath = ''): { path: string; source: 'app' | 'system' }[] {
  return ytdlpCandidates(userData, platform, resourcesPath)
}

// First candidate that exists and runs. `check` returns the version text, or null when it does not run.
export async function selectTool<T extends { path: string }>(cands: T[], exists: (p: string) => boolean, check: (p: string) => string | null | Promise<string | null>): Promise<(T & { version: string }) | null> {
  for (const c of cands) {
    if (!exists(c.path)) continue
    const v = await check(c.path)
    if (v) return { ...c, version: v }
  }
  return null
}

export function versionOf(path: string): string | null {
  try { return execFileSync(path, ['--version'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim() || null } catch { return null }
}
export function versionOfAsync(path: string): Promise<string | null> {
  return new Promise((resolve) => execFile(path, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim() || null)))
}

// ---- checksums ----
export function parseSums(text: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const x = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line)
    if (x) m.set(x[2], x[1].toLowerCase())
  }
  return m
}

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

export function verifyChecksum(data: Uint8Array, sumsText: string, name: string): boolean {
  const want = parseSums(sumsText).get(name)
  return !!want && want === sha256(data)
}

// ---- release ----
export interface ReleaseAssets { tag: string; binUrl: string; sumsUrl: string }

// Only official GitHub release URLs are accepted.
export function pickAssets(rel: any, platform: Platform = process.platform): ReleaseAssets | null {
  const tag = typeof rel?.tag_name === 'string' ? rel.tag_name : ''
  const assets: any[] = Array.isArray(rel?.assets) ? rel.assets : []
  const url = (name: string) => {
    const a = assets.find((x) => x?.name === name)
    const u = typeof a?.browser_download_url === 'string' ? a.browser_download_url : ''
    return u.startsWith(ASSET_PREFIX) ? u : ''
  }
  const binUrl = url(ytdlpAsset(platform)), sumsUrl = url(SUMS_ASSET)
  return tag && binUrl && sumsUrl ? { tag, binUrl, sumsUrl } : null
}

// Does the installed version already match the release?
export const sameVersion = (version: string, tag: string) => !!version && version.replace(/^v/, '') === tag.replace(/^v/, '')

// Check on first run, when asked, and once a day when automatic updates are on.
export function shouldAutoCheck(o: { now: number; last: number; auto: boolean; hasAppTool: boolean }): boolean {
  if (!o.hasAppTool) return true
  return o.auto && o.now - o.last >= DAY
}
// Never replace the tool while a download is running.
export const canInstallNow = (states: string[]) => !states.some((s) => s === 'running' || s === 'waiting')

async function getBytes(url: string, ms: number): Promise<Uint8Array> {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'video-downloader-app', Accept: 'application/octet-stream' }, signal: AbortSignal.timeout(ms) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}

export type UpdateResult = { kind: 'installed'; tag: string; version: string } | { kind: 'current'; tag: string; version: string }

// Downloads the latest yt-dlp, checks the SHA-256 sum, and only then replaces userData/bin/yt-dlp.
export async function checkAndInstall(userData: string, currentVersion: string, platform: Platform = process.platform): Promise<UpdateResult> {
  const r = await fetch(RELEASE_API, { headers: { 'User-Agent': 'video-downloader-app', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`release HTTP ${r.status}`)
  const a = pickAssets(await r.json(), platform)
  if (!a) throw new Error('release has no file for this system')
  if (sameVersion(currentVersion, a.tag)) return { kind: 'current', tag: a.tag, version: currentVersion }
  const sums = Buffer.from(await getBytes(a.sumsUrl, 30000)).toString('utf8')
  const bin = await getBytes(a.binUrl, 300000)
  if (!verifyChecksum(bin, sums, ytdlpAsset(platform))) throw new Error('checksum')
  const dir = join(userData, 'bin')
  mkdirSync(dir, { recursive: true })
  const win = isWin(platform)
  const tmp = join(dir, win ? 'yt-dlp.new.exe' : '.yt-dlp.new'), dest = join(dir, ytdlpInstallName(platform))
  try {
    writeFileSync(tmp, bin)
    if (!win) {
      chmodSync(tmp, 0o755)
      try { execFileSync('/usr/bin/xattr', ['-d', 'com.apple.quarantine', tmp], { stdio: 'ignore' }) } catch { /* no quarantine flag */ }
    }
    const v = await versionOfAsync(tmp)
    if (!v) throw new Error('new file does not run')
    renameSync(tmp, dest)
    return { kind: 'installed', tag: a.tag, version: v }
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { force: true })
  }
}

// Plain words for the user.
export function updateErrorMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : ''
  if (m === 'checksum') return 'The new version did not pass the safety check, so it was not installed. The current version stays.'
  return 'Could not check for updates. The current version stays. Try again later.'
}
