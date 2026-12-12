// Platform rules as pure functions with a `platform` parameter, so plain node can test them. No Electron imports.
import { posix, win32 } from 'node:path'

import { isWin } from './platform-ui.ts'
import type { Platform } from './platform-ui.ts'
export * from './platform-ui.ts'
const pathFor = (p: Platform) => (isWin(p) ? win32 : posix)

export type ToolCandidate = { path: string; source: 'app' | 'system' }

// yt-dlp: the app's own copy first (self-updated), then bundled (Windows) or Homebrew (Mac).
export function ytdlpCandidates(userData: string, platform: Platform = process.platform, resourcesPath = ''): ToolCandidate[] {
  if (isWin(platform)) {
    const j = win32.join
    return [
      { path: j(userData, 'bin', 'yt-dlp.exe'), source: 'app' },
      ...(resourcesPath ? [{ path: j(resourcesPath, 'bin', 'yt-dlp.exe'), source: 'system' as const }] : [])
    ]
  }
  return [
    { path: posix.join(userData, 'bin', 'yt-dlp'), source: 'app' },
    { path: '/opt/homebrew/bin/yt-dlp', source: 'system' },
    { path: '/usr/local/bin/yt-dlp', source: 'system' }
  ]
}

// Where a helper tool (ffmpeg, node) may live.
export function toolDirs(platform: Platform = process.platform, resourcesPath = ''): string[] {
  if (isWin(platform)) return resourcesPath ? [win32.join(resourcesPath, 'bin')] : []
  return ['/opt/homebrew/bin', '/usr/local/bin']
}
export function toolFile(name: string, platform: Platform = process.platform): string { return isWin(platform) ? `${name}.exe` : name }
export function toolPaths(name: string, platform: Platform = process.platform, resourcesPath = ''): string[] {
  return toolDirs(platform, resourcesPath).map((d) => pathFor(platform).join(d, toolFile(name, platform)))
}

// The yt-dlp file name in a GitHub release, and where the app installs its own copy.
export const ytdlpAsset = (platform: Platform = process.platform) => (isWin(platform) ? 'yt-dlp.exe' : 'yt-dlp_macos')
export const ytdlpInstallName = (platform: Platform = process.platform) => (isWin(platform) ? 'yt-dlp.exe' : 'yt-dlp')

// How to stop a child and everything it started.
export type KillPlan = { kind: 'taskkill'; cmd: string; args: string[] } | { kind: 'signal'; pid: number; sig: NodeJS.Signals }
export function killPlan(pid: number, platform: Platform = process.platform, sig: NodeJS.Signals = 'SIGTERM'): KillPlan {
  if (isWin(platform)) return { kind: 'taskkill', cmd: 'taskkill', args: ['/pid', String(pid), '/T', '/F'] }
  return { kind: 'signal', pid: -pid, sig }
}

// Only Mac and Linux put a child in its own process group.
export const spawnOptions = (platform: Platform = process.platform) => (isWin(platform) ? { windowsHide: true } : { detached: true })

// JS runtime for YouTube. Windows always uses Electron itself as Node. Mac keeps Homebrew node when present.
export function jsRuntime(platform: Platform, execPath: string, nodePath?: string): { path: string; electronAsNode: boolean } {
  if (!isWin(platform) && nodePath) return { path: nodePath, electronAsNode: false }
  return { path: execPath, electronAsNode: true }
}
export function runtimeEnv(base: NodeJS.ProcessEnv, electronAsNode: boolean): NodeJS.ProcessEnv {
  return electronAsNode ? { ...base, ELECTRON_RUN_AS_NODE: '1' } : base
}

// Message when yt-dlp or ffmpeg cannot be found.
export function missingToolsMessage(platform: Platform = process.platform): string {
  return isWin(platform)
    ? 'yt-dlp or ffmpeg is missing. Reinstall Haho Video Downloader.'
    : 'yt-dlp or ffmpeg is missing. Install them with Homebrew.'
}


// ---- Windows: save a live recording after a hard stop ----
// taskkill /F cannot let yt-dlp finish the file, so what is left is the .part file(s). ffmpeg can copy them into the final file.
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const baseOf = (p: string) => p.split(/[\\/]/).pop() ?? p
const stemOf = (filename: string) => baseOf(filename).replace(/\.[^.]+$/, '')

export type SalvagePlan = {
  finalName: string      // file name yt-dlp would have made, with the job container
  inputs: string[]       // media part files (names), largest first
  attempts: string[][]   // ffmpeg arguments to try in order, with file names (run ffmpeg inside the folder)
  junk: string[]         // every partial file of this job (names), to delete afterwards
}

// A partial file that belongs to exactly this job: "<stem>.<ext>.part", "<stem>.f137.mp4.part", ".part-Frag12", ".ytdl", ".temp.mp4".
export function isJobPartial(name: string, filename: string): boolean {
  const stem = stemOf(filename)
  if (!stem) return false
  return new RegExp(`^${escRe(stem)}(\\.f[\\w-]+)?\\.\\w+(\\.part(-Frag\\d+)?|\\.ytdl|\\.temp)$|^${escRe(stem)}\\.temp\\.\\w+$`).test(name)
}
const isMediaPart = (name: string) => /\.part$/.test(name)

export function salvageFinalName(filename: string, container: string): string {
  return `${stemOf(filename)}.${container}`
}

// Names are in "files"; sizes are looked up in "sizes" (name -> bytes). Returns null on Mac and Linux (they stop gently).
export function salvagePlan(
  files: string[], sizes: Record<string, number>, filename: string, container: string, platform: Platform = process.platform
): SalvagePlan | null {
  if (!isWin(platform) || !filename) return null
  const junk = files.filter((f) => isJobPartial(f, filename))
  const media = junk.filter((f) => isMediaPart(f) && (sizes[f] ?? 0) > 0).sort((a, b) => (sizes[b] ?? 0) - (sizes[a] ?? 0) || a.localeCompare(b))
  if (media.length === 0) return null
  const finalName = salvageFinalName(filename, container)
  const attempts: string[][] = []
  // A video part and an audio part (".f137" and ".f140"): copy every stream of every part into one file.
  if (media.length > 1) attempts.push(salvageArgs(media, finalName, true))
  // Fallback, and the normal case with one part: the largest single part.
  attempts.push(salvageArgs([media[0]], finalName, false))
  return { finalName, inputs: media, attempts, junk }
}
export function salvageArgs(inputs: string[], out: string, mapAll: boolean): string[] {
  const a = ['-hide_banner', '-y']
  for (const i of inputs) a.push('-i', i)
  if (mapAll) inputs.forEach((_, k) => a.push('-map', String(k)))
  a.push('-c', 'copy', out)
  return a
}
