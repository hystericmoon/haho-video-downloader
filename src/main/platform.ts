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

