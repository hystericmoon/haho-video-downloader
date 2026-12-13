import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { spawn, execFile, ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, basename, dirname, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { errorFix, errorLineId, friendlyError, FULL_DISK_URL, isHttpUrl, parseLine } from './parse'
import { buildArgs, DEFAULT_OPTIONS, normalizeBrowser, normalizeOptions, normalizeSpeed, validateCut } from './args'
import { buildProbeArgs, parseProbe } from './playlist'
import { effectiveBrowser, isWin, jsRuntime, killPlan, missingToolsMessage, runtimeEnv, salvagePlan, spawnOptions, toolPaths, ytdlpInstallName } from './platform'
import { clampParallel, pickToStart } from './queue'
import { qualityLabel } from './format'
import { addEntry, loadHistory, removeEntry, writeJsonAtomic } from './history'
import { canInstallNow, checkAndInstall, selectTool, shouldAutoCheck, toolCandidates, updateErrorMessage, versionOfAsync } from './updater'
import type { EnqueueRequest, FileOptions, HistoryEntry, HistoryView, JobState, ProbeResult, ProgressEvent, Settings, SettingsPatch, ToolInfo } from './types'

// Tests set VD_USER_DATA so they never touch real settings.
// Keep settings, history and yt-dlp in the same folder after the rename.
if (process.env['VD_USER_DATA']) app.setPath('userData', process.env['VD_USER_DATA'])
else app.setPath('userData', join(app.getPath('appData'), 'video-downloader'))

function settingsPath() { return join(app.getPath('userData'), 'settings.json') }
function loadSettings(): Settings {
  const d: Settings = {
    folder: app.getPath('downloads'), maxParallel: 3, speedLimit: 0, browser: 'off', catchLinks: false, autoUpdate: true, lastUpdateCheck: 0,
    options: { ...DEFAULT_OPTIONS }
  }
  try {
    const j = JSON.parse(readFileSync(settingsPath(), 'utf8'))
    if (typeof j.folder === 'string' && existsSync(j.folder)) d.folder = j.folder
    d.maxParallel = clampParallel(j.maxParallel, 3, 5)
    d.speedLimit = normalizeSpeed(j.speedLimit)
    d.browser = effectiveBrowser(normalizeBrowser(j.browser))
    d.catchLinks = j.catchLinks === true
    d.autoUpdate = j.autoUpdate !== false
    d.lastUpdateCheck = typeof j.lastUpdateCheck === 'number' ? j.lastUpdateCheck : 0
    // Older versions stored only "quality".
    d.options = normalizeOptions(j.options ?? { quality: j.quality })
  } catch { /* first run */ }
  return d
}
function saveSettings(s: Settings) { try { writeJsonAtomic(settingsPath(), s) } catch { /* ignore */ } }

function findTool(name: string): string | null {
  for (const p of toolPaths(name, process.platform, process.resourcesPath)) if (existsSync(p)) return p
  return null
}

// ---- yt-dlp: the app's own copy first, then Homebrew ----
const binPath = () => join(app.getPath('userData'), 'bin', ytdlpInstallName(process.platform))
let toolInfo: ToolInfo = { version: '', source: 'none', path: '', phase: 'idle', message: '', lastCheck: 0 }
const ytdlpPath = (): string | null => toolInfo.path || process.env['VD_YTDLP'] || findTool('yt-dlp')

async function refreshTool() {
  const cands = process.env['VD_YTDLP'] ? [{ path: process.env['VD_YTDLP'], source: 'system' as const }] : toolCandidates(app.getPath('userData'), process.platform, process.resourcesPath)
  const t = await selectTool(cands, existsSync, versionOfAsync)
  toolInfo = { ...toolInfo, version: t?.version ?? '', source: t?.source ?? 'none', path: t?.path ?? '', lastCheck: loadSettings().lastUpdateCheck }
  if (t) primeJs(t.path)
  sendTool()
}
const setTool = (p: Partial<ToolInfo>) => { toolInfo = { ...toolInfo, ...p }; sendTool() }
const sendTool = () => { if (win && !win.isDestroyed()) win.webContents.send('tool', toolInfo) }

const jsFlagCache = new Map<string, boolean>()
function primeJs(ytdlp: string) {
  if (jsFlagCache.has(ytdlp)) return
  execFile(ytdlp, ['--help'], { encoding: 'utf8', maxBuffer: 8e6, timeout: 60000, windowsHide: true }, (err, out) => { jsFlagCache.set(ytdlp, !err && String(out).includes('--js-runtimes')) })
}
function jsRuntimeSupported(ytdlp: string): boolean { return jsFlagCache.get(ytdlp) ?? false }

// Updates wait until no download is running.
let updating = false, updatePending = false
async function runUpdate() {
  if (updating) return
  if (!canInstallNow([...jobs.values()].map((j) => j.state))) { updatePending = true; setTool({ phase: 'waiting', message: 'Waiting for downloads to finish' }); return }
  updatePending = false; updating = true
  setTool({ phase: 'checking', message: 'Checking for updates' })
  try {
    const cur = existsSync(binPath()) ? (await versionOfAsync(binPath())) ?? '' : ''
    const r = await checkAndInstall(app.getPath('userData'), cur)
    saveSettings({ ...loadSettings(), lastUpdateCheck: Date.now() })
    await refreshTool()
    setTool(r.kind === 'installed' ? { phase: 'ok', message: `Updated to ${r.version}` } : { phase: 'uptodate', message: 'Up to date' })
  } catch (e) {
    setTool({ phase: 'error', message: updateErrorMessage(e) })
  } finally { updating = false }
}
function autoCheck() {
  if (process.env['VD_NO_UPDATE']) return
  const s = loadSettings()
  if (shouldAutoCheck({ now: Date.now(), last: s.lastUpdateCheck, auto: s.autoUpdate, hasAppTool: existsSync(binPath()) })) runUpdate()
}

let win: BrowserWindow | null = null
const send = (e: ProgressEvent) => { if (win && !win.isDestroyed()) win.webContents.send('progress', e) }

// Mac: the child runs in its own process group, so one signal stops yt-dlp and ffmpeg together.
// Windows: taskkill /T ends the whole tree. It cannot send a gentle stop, so SIGINT becomes a hard stop there.
function killTree(child: ChildProcess | undefined, sig: NodeJS.Signals = 'SIGTERM') {
  if (!child || child.pid === undefined) return
  const plan = killPlan(child.pid, process.platform, sig)
  if (plan.kind === 'taskkill') {
    execFile(plan.cmd, plan.args, { windowsHide: true }, () => { try { child.kill() } catch { /* gone */ } })
    return
  }
  try { process.kill(plan.pid, plan.sig) } catch { try { child.kill(sig) } catch { /* gone */ } }
}

// The JavaScript runtime for YouTube: Homebrew node on Mac when present, else Electron itself running as plain Node.
function jsInfo() { return jsRuntime(process.platform, process.execPath, findTool('node') ?? undefined) }

// ---- probe: is this one video or a list? ----
const probes = new Map<string, ChildProcess>()

function probe(id: string, url: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    if (!isHttpUrl(url)) return resolve({ kind: 'error', message: 'This does not look like a web link. Check it and try again.' })
    const ytdlp = ytdlpPath()
    if (!ytdlp || !findTool('ffmpeg')) return resolve({ kind: 'error', message: missingToolsMessage() })
    const browser = loadSettings().browser
    const js = jsInfo()
    const child = spawn(ytdlp, buildProbeArgs(url.trim(), js.path, jsRuntimeSupported(ytdlp), browser), { stdio: ['ignore', 'pipe', 'pipe'], env: runtimeEnv(process.env, js.electronAsNode), ...spawnOptions() })
    probes.set(id, child)
    const chunks: Buffer[] = []
    let err = '', size = 0, killed = false
    const timer = setTimeout(() => { killed = true; killTree(child) }, 180000)
    child.stdout.on('data', (d: Buffer) => { size += d.length; if (size < 200e6) chunks.push(d) })
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000) })
    child.on('error', () => { clearTimeout(timer); probes.delete(id); resolve({ kind: 'error', message: 'The download tool could not start.' }) })
    child.on('close', (code) => {
      clearTimeout(timer); probes.delete(id)
      if (killed) return resolve({ kind: 'error', message: '' })
      if (code !== 0) return resolve({ kind: 'error', message: friendlyError(err, browser), fix: errorFix(err, browser) })
      try { resolve(parseProbe(JSON.parse(Buffer.concat(chunks).toString('utf8')), url)) }
      catch { resolve({ kind: 'error', message: friendlyError('') }) }
    })
  })
}

// ---- download queue ----
interface Job {
  id: string; url: string; options: FileOptions; folder: string
  playlist: { title: string; indexes: number[]; ids: string[] } | null
  state: JobState
  child?: ChildProcess
  stopping: null | 'pause' | 'cancel' | 'remove' | 'stop'
  filename: string
  done: Set<number>; failed: Map<number, string>
  resumed: boolean
  live: boolean; wait: boolean
  title: string; thumbnail: string; site: string; domain: string
  path: string; size: number
}
const jobs = new Map<string, Job>()

const jobPatch = (j: Job, patch: Extract<ProgressEvent, { type: 'job' }>['patch']) => send({ type: 'job', id: j.id, patch })
const itemPatch = (j: Job, index: number, patch: Extract<ProgressEvent, { type: 'item' }>['patch']) => send({ type: 'item', id: j.id, index, patch })
function setState(j: Job, state: JobState, extra: Extract<ProgressEvent, { type: 'job' }>['patch'] = {}) { j.state = state; jobPatch(j, { state, ...extra }) }

// ---- history ----
const historyPath = () => join(app.getPath('userData'), 'history.json')
let history: HistoryEntry[] | null = null
const getHistory = () => (history ??= loadHistory(historyPath()))
const sendHistory = () => { if (win && !win.isDestroyed()) win.webContents.send('history') }
function saveHistory(list: HistoryEntry[]) {
  history = list
  try { writeJsonAtomic(historyPath(), list) } catch { /* ignore */ }
  sendHistory()
}
// Ends a job and writes it to the history.
function endJob(j: Job, state: 'done' | 'error' | 'cancelled', extra: Extract<ProgressEvent, { type: 'job' }>['patch'] = {}) {
  setState(j, state, extra)
  const e: HistoryEntry = {
    id: randomUUID(), title: j.title || j.url, url: j.url, site: j.site, domain: j.domain, thumbnail: j.thumbnail,
    path: state === 'done' ? (extra.path || j.path || j.folder) : '', size: state === 'done' ? j.size : 0, date: Date.now(),
    quality: qualityLabel(j.options, j.live), status: state
  }
  if (j.playlist) e.count = j.done.size
  if (state === 'error' && extra.message) e.message = extra.message
  saveHistory(addEntry(getHistory(), e))
}
function sizeOf(p: string): number { try { return statSync(p).size } catch { return 0 } }
// Total size of every file that starts with the output name (covers the .part file of a live recording).
function sizeOfStem(filename: string): number {
  if (!filename) return 0
  const dir = dirname(filename), stem = basename(filename).replace(/\.[^.]+$/, '')
  let t = 0
  try { for (const f of readdirSync(dir)) if (f.startsWith(stem)) t += sizeOf(join(dir, f)) } catch { /* ignore */ }
  return t
}
// The finished file of a live recording, once it was stopped.
function findFinished(filename: string): string {
  if (!filename) return ''
  const dir = dirname(filename), stem = basename(filename).replace(/\.[^.]+$/, '')
  try {
    const l = readdirSync(dir).filter((f) => f.startsWith(stem) && !/\.(part|ytdl)$/.test(f) && !/\.f[\w-]+\.\w+$/.test(f) && sizeOf(join(dir, f)) > 0)
    return l[0] ? join(dir, l[0]) : ''
  } catch { return '' }
}

function cleanPartials(folder: string, filename: string) {
  if (!filename) return
  const stem = basename(filename).replace(/\.[^.]+$/, '')
  const dir = isAbsolute(filename) ? dirname(filename) : folder
  try {
    for (const f of readdirSync(dir)) {
      if (f.startsWith(stem) && (/\.(part|ytdl)$/.test(f) || /\.f[\w-]+\.\w+(\.part)?$/.test(f))) rmSync(join(dir, f), { force: true })
    }
  } catch { /* ignore */ }
}

// Windows only. Copy the partial files of a hard-stopped live job into the final file with ffmpeg. Returns the path, or '' on failure.
async function salvageRecording(j: Job, ffmpeg: string): Promise<string> {
  if (!j.filename) return ''
  const dir = isAbsolute(j.filename) ? dirname(j.filename) : j.folder
  const container = (j.options.quality === 'audio' ? j.options.audioFormat : j.options.videoFormat) || extname(j.filename).slice(1)
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return '' }
  const sizes: Record<string, number> = {}
  for (const n of names) sizes[n] = sizeOf(join(dir, n))
  const plan = salvagePlan(names, sizes, j.filename, container, process.platform)
  if (!plan) return ''
  const out = join(dir, plan.finalName)
  let ok = ''
  for (const a of plan.attempts) {
    // Inputs are names; run in the folder so the arguments stay short.
    const done = await new Promise<boolean>((res) => {
      execFile(ffmpeg, a, { cwd: dir, windowsHide: true, timeout: 120000 }, (err) => res(!err))
    })
    if (done && sizeOf(out) > 0) { ok = out; break }
    rmSync(out, { force: true })
  }
  if (ok) for (const f of plan.junk) rmSync(join(dir, f), { force: true })
  return ok
}

function pump() {
  const list = [...jobs.values()]
  if (updatePending && canInstallNow(list.map((j) => j.state))) { runUpdate(); return }
  for (const i of pickToStart(list.map((j) => j.state), loadSettings().maxParallel)) runJob(list[i])
}

function runJob(j: Job) {
  const ytdlp = ytdlpPath(), ffmpeg = findTool('ffmpeg')
  if (!ytdlp || !ffmpeg) { endJob(j, 'error', { message: missingToolsMessage() }); return }
  const st = loadSettings()
  const pl = j.playlist
  const runIdx = pl ? pl.indexes.filter((i) => !j.done.has(i)) : []
  if (pl && runIdx.length === 0) { finishPlaylist(j, 0, '', st.browser); return }
  const js = jsInfo()
  const args = buildArgs({
    url: j.url, options: j.options, folder: j.folder, ffmpeg, nodePath: js.path,
    jsRuntimeSupported: jsRuntimeSupported(ytdlp), playlist: pl ? { title: pl.title, indexes: runIdx } : undefined, resume: j.resumed,
    browser: st.browser, speedLimit: st.speedLimit, live: j.live ? { wait: j.wait } : undefined
  })
  ;(globalThis as any).__vdLastArgs = args // for tests
  j.state = 'running'; j.stopping = null
  jobPatch(j, { state: 'running', message: '', speed: '', eta: '', fix: '' })
  if (pl) for (const i of runIdx) { j.failed.delete(i); itemPatch(j, i, { status: 'pending', message: '' }) }
  const child = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'], env: runtimeEnv(process.env, js.electronAsNode), ...spawnOptions() })
  j.child = child
  // Live recording: show the size and time from the files on disk.
  let ticker: NodeJS.Timeout | undefined, liveStart = 0
  if (j.live) ticker = setInterval(() => {
    const bytes = sizeOfStem(j.filename)
    if (bytes > 0 && !liveStart) liveStart = Date.now()
    jobPatch(j, { bytes, elapsed: liveStart ? (Date.now() - liveStart) / 1000 : 0 })
  }, 1000)
  let out = '', errBuf = '', errAll = '', cur = 0, maxPct = 0, filePath = ''
  const overall = (pct: number) => {
    if (!pl) return pct
    const total = pl.indexes.length
    return Math.min(100, ((j.done.size + j.failed.size + (pct / 100)) / total) * 100)
  }
  const onOut = (line: string) => {
    const p = parseLine(line)
    if (!p) return
    if (p.kind === 'item') {
      cur = runIdx[p.pos - 1] ?? 0; maxPct = 0
      if (cur) itemPatch(j, cur, { status: 'running', percent: 0 })
    } else if (p.kind === 'meta') {
      // yt-dlp is quiet (because of --print), so the playlist position comes from the meta line.
      if (pl && p.index && pl.indexes.includes(p.index) && p.index !== cur) {
        cur = p.index; maxPct = 0
        itemPatch(j, cur, { status: 'running', percent: 0, ...(p.title ? { title: p.title } : {}) })
      }
      j.filename = p.filename
      if (!pl) { j.title = p.title || j.title; j.thumbnail = p.thumbnail || j.thumbnail; j.site = p.site || j.site; j.domain = p.domain || j.domain; jobPatch(j, { title: p.title, thumbnail: p.thumbnail, site: p.site, domain: p.domain }) }
      else if (p.domain) { j.site = p.site || j.site; j.domain = p.domain; jobPatch(j, { domain: p.domain, site: p.site }) }
    } else if (p.kind === 'progress') {
      maxPct = Math.max(maxPct, p.percent)
      if (pl && cur) itemPatch(j, cur, { percent: maxPct })
      jobPatch(j, { percent: overall(maxPct), speed: p.speed, eta: p.eta })
    } else if (p.kind === 'file') {
      filePath = p.path
      j.path = pl ? dirname(filePath) : filePath
      j.size += sizeOf(filePath)
      if (pl && cur) { j.done.add(cur); itemPatch(j, cur, { status: 'done', percent: 100 }); jobPatch(j, { percent: overall(0), path: filePath }) }
    }
  }
  const onErr = (line: string) => {
    if (!line.startsWith('ERROR:') || !pl) return
    const id = errorLineId(line)
    const k = id ? pl.ids.indexOf(id) : -1
    const idx = k >= 0 ? pl.indexes[k] : cur
    if (!idx || j.done.has(idx)) return
    const msg = friendlyError(line, st.browser)
    j.failed.set(idx, msg)
    itemPatch(j, idx, { status: 'error', message: msg })
    jobPatch(j, { percent: overall(0) })
  }
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString(); const lines = out.split('\n'); out = lines.pop() ?? ''
    lines.forEach(onOut)
  })
  child.stderr.on('data', (d: Buffer) => {
    const s = d.toString(); errAll = (errAll + s).slice(-4000)
    errBuf += s; const lines = errBuf.split('\n'); errBuf = lines.pop() ?? ''
    lines.forEach(onErr)
  })
  child.on('error', () => { if (ticker) clearInterval(ticker); j.child = undefined; endJob(j, 'error', { message: 'The download tool could not start.' }); pump() })
  child.on('close', (code) => {
    if (ticker) clearInterval(ticker)
    j.child = undefined
    if (errBuf) onErr(errBuf)
    if (j.stopping === 'remove') { jobs.delete(j.id); cleanPartials(j.folder, j.filename); pump(); return }
    if (j.stopping === 'cancel') {
      cleanPartials(j.folder, j.filename)
      if (pl) for (const i of runIdx) if (!j.done.has(i)) itemPatch(j, i, { status: 'pending', percent: 0, message: '' })
      endJob(j, 'cancelled', { speed: '', eta: '' })
    } else if (j.stopping === 'pause') {
      j.resumed = true
      setState(j, 'paused', { speed: '', eta: '' })
    } else if (j.stopping === 'stop') {
      // Recording was stopped on purpose: keep the file if there is one.
      const f = filePath && existsSync(filePath) ? filePath : findFinished(j.filename)
      if (f) { j.path = f; j.size = sizeOf(f); endJob(j, 'done', { path: f, speed: '', eta: '', bytes: j.size }) }
      else if (isWin(process.platform)) {
        // Hard stop on Windows: try to turn the .part file(s) into a playable file.
        j.stopping = null
        void salvageRecording(j, ffmpeg).then((sv) => {
          if (sv) { j.path = sv; j.size = sizeOf(sv); endJob(j, 'done', { path: sv, speed: '', eta: '', bytes: j.size }) }
          else { cleanPartials(j.folder, j.filename); endJob(j, 'error', { message: 'The recording was empty, so nothing was saved.', speed: '', eta: '' }) }
          pump()
        })
        return
      }
      else { cleanPartials(j.folder, j.filename); endJob(j, 'error', { message: 'The recording was empty, so nothing was saved.', speed: '', eta: '' }) }
    } else if (pl) {
      finishPlaylist(j, code ?? 1, errAll, st.browser)
    } else if (code === 0 || (filePath && existsSync(filePath))) {
      // A side step such as subtitles can fail after the video itself was saved. Keep the video.
      endJob(j, 'done', { percent: 100, path: filePath || j.folder, speed: '', eta: '' })
    } else {
      cleanPartials(j.folder, j.filename)
      endJob(j, 'error', { message: friendlyError(errAll, st.browser), fix: errorFix(errAll, st.browser), speed: '', eta: '' })
    }
    pump()
  })
}

function finishPlaylist(j: Job, code: number, errAll = '', browser: Settings['browser'] = 'off') {
  const pl = j.playlist!
  for (const i of pl.indexes) {
    if (j.done.has(i) || j.failed.has(i)) continue
    if (code === 0) { j.done.add(i); itemPatch(j, i, { status: 'done', percent: 100 }) }
    else { const m = friendlyError(errAll, browser); j.failed.set(i, m); itemPatch(j, i, { status: 'error', message: m }) }
  }
  if (j.done.size > 0) endJob(j, 'done', { percent: 100, speed: '', eta: '', message: '' })
  else endJob(j, 'error', { message: [...j.failed.values()][0] ?? friendlyError(errAll, browser), fix: errorFix(errAll, browser), speed: '', eta: '' })
}

function enqueue(p: EnqueueRequest): { ok: true } | { ok: false; error: string } {
  if (typeof p?.id !== 'string' || typeof p?.url !== 'string' || !isHttpUrl(p.url)) return { ok: false, error: 'This does not look like a web link. Check it and try again.' }
  if (jobs.has(p.id)) return { ok: false, error: 'Already added.' }
  const options = normalizeOptions(p.options)
  const cut = validateCut(options.from, options.to)
  if (!cut.ok) return { ok: false, error: cut.error }
  let playlist: Job['playlist'] = null
  if (p.playlist) {
    const idx = Array.isArray(p.playlist.indexes) ? p.playlist.indexes.filter((n) => Number.isInteger(n) && n > 0 && n < 100000).slice(0, 1000) : []
    if (!idx.length) return { ok: false, error: 'Pick at least one video.' }
    const ids = Array.isArray(p.playlist.ids) ? p.playlist.ids.map(String) : []
    playlist = { title: String(p.playlist.title ?? 'Playlist'), indexes: idx, ids: idx.map((_, k) => ids[k] ?? '') }
  }
  const m = (p.meta && typeof p.meta === 'object' ? p.meta : {}) as Record<string, unknown>
  const t = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : '')
  const j: Job = {
    id: p.id, url: p.url.trim(), options, folder: loadSettings().folder, playlist, state: 'waiting', stopping: null, filename: '', done: new Set(), failed: new Map(), resumed: false,
    live: p.live === true, wait: p.wait === true,
    title: playlist ? playlist.title : t(m.title), thumbnail: t(m.thumbnail), site: t(m.site), domain: t(m.domain), path: '', size: 0
  }
  jobs.set(j.id, j)
  jobPatch(j, { state: 'waiting' })
  pump()
  return { ok: true }
}

function control(id: string, action: 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'stop') {
  const pr = probes.get(id)
  if (pr) { killTree(pr); return }
  const j = jobs.get(id)
  if (!j) return
  const live = j.state === 'running' && j.child
  if (action === 'pause') {
    if (live) { j.stopping = 'pause'; killTree(j.child) }
    else if (j.state === 'waiting') setState(j, 'paused')
  } else if (action === 'stop') {
    // Stop a live recording the gentle way, so the file is finished and plays.
    if (live && j.live) {
      j.stopping = 'stop'; killTree(j.child, 'SIGINT')
      const c = j.child
      setTimeout(() => { if (j.child === c && c) killTree(c, 'SIGTERM') }, 30000)
    }
  } else if (action === 'resume') {
    if (j.state === 'paused') { setState(j, 'waiting'); pump() }
  } else if (action === 'retry') {
    if (j.state === 'error' || j.state === 'cancelled') { j.resumed = false; setState(j, 'waiting', { message: '', percent: 0 }); pump() }
  } else if (action === 'cancel') {
    if (live) { j.stopping = 'cancel'; killTree(j.child) }
    else if (j.state === 'waiting' || j.state === 'paused') { cleanPartials(j.folder, j.filename); endJob(j, 'cancelled') }
  } else if (action === 'remove') {
    if (live) { j.stopping = 'remove'; killTree(j.child) }
    else { jobs.delete(id); pump() }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 560, height: 720, minWidth: 520, minHeight: 640, resizable: true,
    backgroundColor: '#141416',
    ...(isWin(process.platform)
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#141416', symbolColor: '#ffffff', height: 56 }, icon: app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico') }
      : { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } }),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  ipcMain.handle('getSettings', () => loadSettings())
  ipcMain.handle('setSettings', (_e, p: SettingsPatch) => {
    const cur = loadSettings(), n: Settings = { ...cur }
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    if ('maxParallel' in o) n.maxParallel = clampParallel(o.maxParallel, cur.maxParallel, 5)
    if ('speedLimit' in o) n.speedLimit = normalizeSpeed(o.speedLimit)
    if ('browser' in o) n.browser = effectiveBrowser(normalizeBrowser(o.browser))
    if ('catchLinks' in o) n.catchLinks = o.catchLinks === true
    if ('autoUpdate' in o) n.autoUpdate = o.autoUpdate === true
    if ('options' in o) n.options = normalizeOptions(o.options)
    saveSettings(n)
    if (n.maxParallel > cur.maxParallel) pump()
    if (n.autoUpdate && !cur.autoUpdate) autoCheck()
    return n
  })
  ipcMain.handle('setOptions', (_e, o: unknown) => { saveSettings({ ...loadSettings(), options: normalizeOptions(o) }) })
  ipcMain.handle('pickFolder', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: loadSettings().folder })
    if (r.canceled || !r.filePaths[0]) return null
    saveSettings({ ...loadSettings(), folder: r.filePaths[0] })
    return r.filePaths[0]
  })
  ipcMain.handle('probe', (_e, p: { id: string; url: string }) => {
    if (typeof p?.id !== 'string' || typeof p?.url !== 'string') return { kind: 'error', message: 'This link didn’t work. Check it and try again.' } as ProbeResult
    return probe(p.id, p.url)
  })
  ipcMain.handle('enqueue', (_e, p: EnqueueRequest) => enqueue(p))
  ipcMain.handle('control', (_e, id: unknown, action: unknown) => {
    if (typeof id === 'string' && ['pause', 'resume', 'retry', 'cancel', 'remove', 'stop'].includes(action as string)) control(id, action as any)
  })
  ipcMain.handle('revealInFinder', (_e, p: string) => {
    if (typeof p === 'string' && existsSync(p)) shell.showItemInFolder(p)
  })
  // The clipboard is read only when the window asks (on focus, or on paste).
  ipcMain.handle('readClipboard', async () => String(await clipboard.readText()).slice(0, 2000))
  ipcMain.handle('copyText', async (_e, t: unknown) => { if (typeof t === 'string') await clipboard.writeText(t.slice(0, 2000)) })
  ipcMain.handle('openFullDisk', () => shell.openExternal(FULL_DISK_URL))
  ipcMain.handle('historyList', (): HistoryView[] => getHistory().map((e) => ({ ...e, exists: !!e.path && existsSync(e.path) })))
  ipcMain.handle('historyRemove', (_e, id: unknown) => { if (typeof id === 'string') saveHistory(removeEntry(getHistory(), id)) })
  ipcMain.handle('historyClear', () => { saveHistory([]) })
  ipcMain.handle('getToolInfo', () => toolInfo)
  ipcMain.handle('checkUpdate', async () => { await runUpdate(); return toolInfo })
  refreshTool().then(autoCheck)
  setInterval(autoCheck, 3600e3)
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('before-quit', () => {
  for (const j of jobs.values()) { j.stopping = 'cancel'; killTree(j.child) }
  for (const c of probes.values()) killTree(c)
})
app.on('window-all-closed', () => app.quit())
