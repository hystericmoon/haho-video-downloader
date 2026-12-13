// The app's own updates on Mac (Squirrel.Mac needs a signed app, so this is a small custom updater).
// No Electron imports, so every part can be tested from plain node.
import { createHash } from 'node:crypto'
import { accessSync, constants, createWriteStream, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { parseSums } from './updater.ts'

export const REPO = 'hystericmoon/haho-video-downloader'
export const RELEASE_FEED = `https://api.github.com/repos/${REPO}/releases/latest`
export const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`
export const SUMS_NAME = 'SHA256SUMS.txt'
export const READ_ONLY_MESSAGE = 'Move Haho Video Downloader to Applications to get updates.'

// ---- versions ----
export function parseSemver(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v).trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
// 1 when a is newer, -1 when older, 0 when equal or not comparable. A pre-release suffix sorts before the same number without one.
export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a), y = parseSemver(b)
  if (!x || !y) return 0
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1
  const pa = /[-]/.test(a.replace(/^v/, '').split('+')[0]), pb = /[-]/.test(b.replace(/^v/, '').split('+')[0])
  return pa === pb ? 0 : pa ? -1 : 1
}
export const isNewer = (latest: string, current: string) => compareSemver(latest, current) > 0

// ---- release ----
export const zipName = (version: string) => `Haho-Video-Downloader-${version}-mac-arm64.zip`
export interface AppAssets { version: string; zipUrl: string; zipName: string; sumsUrl: string }

export function isAllowedUrl(url: unknown, feed = ''): boolean {
  if (typeof url !== 'string') return false
  if (url.startsWith(DOWNLOAD_PREFIX)) return true
  if (!feed) return false
  try { const o = new URL(feed).origin; return url.startsWith(o + '/') } catch { return false }
}

// Returns the newer release's files, or null when there is nothing to install.
export function pickAppAssets(rel: any, current: string, feed = ''): AppAssets | null {
  if (!rel || rel.draft === true || rel.prerelease === true) return null
  const tag = typeof rel.tag_name === 'string' ? rel.tag_name : ''
  const version = tag.replace(/^v/, '')
  if (!parseSemver(version) || !isNewer(version, current)) return null
  const assets: any[] = Array.isArray(rel.assets) ? rel.assets : []
  const url = (name: string) => {
    const a = assets.find((x) => x?.name === name)
    return isAllowedUrl(a?.browser_download_url, feed) ? (a.browser_download_url as string) : ''
  }
  const zipUrl = url(zipName(version)), sumsUrl = url(SUMS_NAME)
  return zipUrl && sumsUrl ? { version, zipUrl, zipName: zipName(version), sumsUrl } : null
}

export function checksumOk(sha: string, sumsText: string, name: string): boolean {
  const want = parseSums(sumsText).get(name)
  return !!want && want === sha.toLowerCase()
}

// ---- when to restart ----
// Never interrupt a running download.
export const restartDecision = (states: string[]): 'restart' | 'ask' => states.some((s) => s === 'running' || s === 'waiting') ? 'ask' : 'restart'

// ---- where the app lives ----
// /Applications/X.app/Contents/MacOS/X -> /Applications/X.app
export function appRootOf(execPath: string): string | null {
  const i = execPath.indexOf('.app/Contents/')
  return i < 0 ? null : execPath.slice(0, i + 4)
}
export function isWritable(dir: string): boolean {
  try { accessSync(dir, constants.W_OK); return true } catch { return false }
}
export const canReplaceApp = (appRoot: string) => isWritable(dirname(appRoot)) && isWritable(appRoot)

// ---- install script ----
export const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

// A small sh script: wait for the app to exit, swap the bundle, restore the old one when the copy fails.
export function buildInstallScript(o: { pid: number; appPath: string; newPath: string; cleanupDir: string; reopen: boolean }): string {
  const old = shQuote(o.appPath), neu = shQuote(o.newPath)
  const bak = shQuote(join(dirname(o.appPath), `.${basename(o.appPath)}.old-update`))
  return `#!/bin/sh
# Written by Haho Video Downloader to install an update.
PID=${Math.trunc(o.pid)}
OLD=${old}
NEW=${neu}
BAK=${bak}
i=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.5
  i=$((i + 1))
  if [ "$i" -gt 240 ]; then exit 1; fi
done
rm -rf "$BAK"
if ! mv "$OLD" "$BAK"; then
${o.reopen ? '  open "$OLD"\n' : ''}  exit 1
fi
if /usr/bin/ditto "$NEW" "$OLD"; then
  rm -rf "$BAK"
else
  rm -rf "$OLD"
  mv "$BAK" "$OLD"
${o.reopen ? '  open "$OLD"\n' : ''}  exit 1
fi
/usr/bin/xattr -dr com.apple.quarantine "$OLD" 2>/dev/null
rm -rf ${shQuote(o.cleanupDir)}
${o.reopen ? 'open "$OLD"\n' : ''}exit 0
`
}

// ---- disk work ----
const run = (cmd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile(cmd, args, { encoding: 'utf8', timeout: 120000 }, (e, out) => e ? reject(e) : resolve(String(out).trim())))
export const plistValue = (plist: string, key: string) => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist])

export async function getJson(url: string, ms = 30000): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': 'haho-video-downloader', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(ms) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}
async function getText(url: string): Promise<string> {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'haho-video-downloader' }, signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.text()
}

// Streams the zip to disk and returns its SHA-256.
async function downloadTo(url: string, dest: string, onPercent: (p: number) => void): Promise<string> {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'haho-video-downloader' }, signal: AbortSignal.timeout(900000) })
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
  const total = Number(r.headers.get('content-length')) || 0
  const hash = createHash('sha256'), out = createWriteStream(dest)
  let got = 0
  try {
    for await (const chunk of r.body as any as AsyncIterable<Uint8Array>) {
      hash.update(chunk); got += chunk.length
      if (!out.write(chunk)) await new Promise((res) => out.once('drain', res))
      if (total) onPercent(Math.min(99, Math.floor((got / total) * 100)))
    }
  } finally {
    await new Promise<void>((res) => out.end(res))
  }
  return hash.digest('hex')
}

export const updateDir = (userData: string) => join(userData, 'app-update')

export interface Prepared { version: string; newPath: string; dir: string }

// Download, check the SHA-256, unpack, and check that it is this app in the promised version. Any failure removes everything.
export async function downloadAndPrepare(a: AppAssets, userData: string, appId: string, onPercent: (p: number) => void): Promise<Prepared> {
  const dir = updateDir(userData)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  try {
    const sums = await getText(a.sumsUrl)
    const zip = join(dir, a.zipName)
    const sha = await downloadTo(a.zipUrl, zip, onPercent)
    if (!checksumOk(sha, sums, a.zipName)) throw new Error('checksum')
    const out = join(dir, 'new')
    mkdirSync(out)
    await run('/usr/bin/ditto', ['-x', '-k', zip, out])
    const bundle = readdirSync(out).find((f) => f.endsWith('.app'))
    if (!bundle) throw new Error('bundle')
    const newPath = join(out, bundle)
    const plist = join(newPath, 'Contents', 'Info.plist')
    if ((await plistValue(plist, 'CFBundleIdentifier')) !== appId) throw new Error('bundle')
    if ((await plistValue(plist, 'CFBundleShortVersionString')) !== a.version) throw new Error('bundle')
    rmSync(zip, { force: true })
    return { version: a.version, newPath, dir }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

export function appUpdateErrorMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : ''
  if (m === 'checksum' || m === 'bundle') return 'The new version did not pass the safety check, so it was not installed. The current version stays.'
  return 'Could not check for updates. The current version stays. Try again later.'
}

