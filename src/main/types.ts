// Shared types. No imports, no runtime dependencies on Electron.
// 'tv' = plays on an old TV: H.264 + AAC in MP4, at most 1080p. Converted when needed.
export type Quality = 'best' | '4k' | '1080' | '720' | 'tv' | 'audio'
export type VideoFormat = 'mp4' | 'mkv'
export type AudioFormat = 'mp3' | 'm4a' | 'flac'
export type SubMode = 'off' | 'file' | 'embed'

export interface FileOptions {
  quality: Quality
  videoFormat: VideoFormat
  audioFormat: AudioFormat
  subs: SubMode
  subLangs: string
  extras: boolean // cover, details, chapters
  sponsor: boolean // skip sponsor parts (YouTube only)
  from: string // cut start, mm:ss or hh:mm:ss, empty = off
  to: string
  liveFromStart: boolean // live streams: record from the start (YouTube only)
}

export type Browser = 'off' | 'safari' | 'chrome' | 'firefox' | 'brave' | 'edge'
export type SpeedLimit = 0 | 1 | 5 | 10 | 50 // MB/s, 0 = off

export interface Settings {
  folder: string
  maxParallel: number // 1 to 5
  speedLimit: SpeedLimit
  browser: Browser
  catchLinks: boolean
  autoUpdate: boolean // yt-dlp tool updates
  appAutoUpdate: boolean // the app's own updates
  notify: boolean // system message when a download ends and the window is in the background
  lastUpdateCheck: number // ms since epoch, 0 = never
  options: FileOptions
}

export type SettingsPatch = Partial<Omit<Settings, 'folder' | 'lastUpdateCheck'>>

export type UpdatePhase = 'idle' | 'checking' | 'waiting' | 'installing' | 'ok' | 'uptodate' | 'error'
export interface ToolInfo {
  version: string // empty when no tool found
  source: 'app' | 'system' | 'none'
  path: string
  phase: UpdatePhase
  message: string
  lastCheck: number
}

export type LiveKind = '' | 'live' | 'upcoming'

export interface HistoryEntry {
  id: string; title: string; url: string; site: string; domain: string; thumbnail: string
  path: string; size: number; date: number; quality: string
  status: 'done' | 'error' | 'cancelled'
  count?: number // videos in a playlist
  message?: string
}
export interface HistoryView extends HistoryEntry { exists: boolean }

export interface PlaylistItem { index: number; id: string; title: string; duration: number | null; thumbnail: string; url: string }

// Estimated file size in bytes for each quality. A key is missing when the size is not known.
export type SizeTable = Partial<Record<'best' | '4k' | '1080' | '720' | 'audio', number>>

export type ProbeResult =
  | { kind: 'video'; title: string; thumbnail: string; site: string; domain: string; live?: 'live' | 'upcoming'; duration: number | null; sizes: SizeTable; maxHeight: number | null }
  | { kind: 'playlist'; title: string; thumbnail: string; site: string; domain: string; items: PlaylistItem[]; capped: boolean }
  | { kind: 'error'; message: string; fix?: Fix }

// A button that helps the user fix a problem.
export type Fix = '' | 'fulldisk'
// 'upcoming' lives only in the window: a scheduled stream that is not queued yet.
export type JobState = 'probing' | 'waiting' | 'running' | 'paused' | 'done' | 'error' | 'cancelled' | 'upcoming'
export type ItemStatus = 'waiting' | 'running' | 'paused' | 'done' | 'error' | 'cancelled'
export type ItemAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove'

export interface ItemView { index: number; id: string; title: string; duration: number | null; thumbnail: string; status: ItemStatus; percent: number; speed: string; eta: string; path: string; message: string; note?: string }

export interface JobView {
  id: string; url: string; kind: 'single' | 'playlist'; state: JobState
  title: string; thumbnail: string; site: string; domain: string
  percent: number; speed: string; eta: string; path: string; message: string
  live: LiveKind; bytes: number; elapsed: number; fix: Fix
  note?: string // what a running job does after the download, such as "Converting for TV"
  items: ItemView[]
}

export interface EnqueueRequest {
  id: string; url: string; options: FileOptions
  live?: boolean; wait?: boolean
  meta?: { title: string; thumbnail: string; site: string; domain: string }
  playlist?: { title: string; indexes: number[]; ids: string[]; urls?: string[] }
}

export type ProgressEvent =
  | { type: 'job'; id: string; patch: Partial<Omit<JobView, 'id' | 'items'>> }
  | { type: 'item'; id: string; index: number; patch: Partial<Omit<ItemView, 'index'>> }

export type AppUpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'uptodate' | 'error'
export interface AppUpdateInfo {
  current: string // running version
  latest: string // newer version found, empty when none
  phase: AppUpdatePhase
  percent: number
  message: string // plain error text
  waiting: boolean // will restart when downloads finish
}
