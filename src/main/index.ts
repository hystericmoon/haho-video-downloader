import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, shell } from 'electron'
import { spawn, execFile, ChildProcess } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs'
import { join, basename, dirname, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { errorFix, errorLineId, friendlyError, FULL_DISK_URL, isHttpUrl, parseLine } from './parse'
import { batchFolderName, buildArgs, containerOf, DEFAULT_OPTIONS, normalizeBrowser, normalizeOptions, normalizeSpeed, siteFolderName, validateCut } from './args'
import { buildProbeArgs, parseProbe } from './playlist'
import { effectiveBrowser, isWin, jsRuntime, killPlan, missingToolsMessage, runtimeEnv, salvagePlan, spawnOptions, toolPaths, ytdlpInstallName } from './platform'
import { applyOrder, clampParallel, groupState, itemNext, pickToStart, startOrder } from './queue'
import type { ItemCmd, ItemState } from './queue'
import { formatElapsed, qualityLabel } from './format'
import { mp4FastStart, softwareEncoder, TV_ENCODERS, TV_PROBE_ARGS, tvArgs, tvEncoderTest, tvFinalName, tvPlan, tvProgress, tvReady, tvTempName, tvVerified } from './tv'
import type { TvEncoder, TvPlan } from './tv'
import { dockPlan, notifyDecision } from './alerts'
import { isKnownPath } from './play'
import { addEntry, loadHistory, removeEntry, writeJsonAtomic } from './history'
import { canInstallNow, checkAndInstall, selectTool, shouldAutoCheck, toolCandidates, updateErrorMessage, versionOfAsync } from './updater'
import { applyAppAutoSetting, checkAppUpdate, downloadAppUpdate, getAppUpdate, initAppUpdate, installAppUpdate, setRestartWhenIdle } from './appupdate-ctl'
import type { AppUpdateInfo, EnqueueRequest, Fix, FileOptions, HistoryEntry, HistoryView, JobState, ProbeResult, ProgressEvent, Settings, SettingsPatch, ToolInfo } from './types'

// Tests set VD_USER_DATA so they never touch real settings.
// Keep settings, history and yt-dlp in the same folder after the rename.
if (process.env['VD_USER_DATA']) app.setPath('userData', process.env['VD_USER_DATA'])
else app.setPath('userData', join(app.getPath('appData'), 'video-downloader'))

// Tests set VD_QUIET: the window is there but invisible, never takes the focus, and the app has no Dock icon.
const quiet = !!process.env['VD_QUIET']
if (quiet && process.platform === 'darwin') app.setActivationPolicy('accessory')

function settingsPath() { return join(app.getPath('userData'), 'settings.json') }
function loadSettings(): Settings {
  const d: Settings = {
    folder: app.getPath('downloads'), maxParallel: 3, speedLimit: 0, browser: 'off', catchLinks: false, autoUpdate: true, appAutoUpdate: true, notify: true, lastUpdateCheck: 0,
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
    d.appAutoUpdate = j.appAutoUpdate !== false
    d.notify = j.notify !== false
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
  if (!canInstallNow(slots().map((s) => s.state))) { updatePending = true; setTool({ phase: 'waiting', message: 'Waiting for downloads to finish' }); return }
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
// A batch (playlist or several links) is one card with one download process per video.
interface Item {
  index: number; id: string; url: string
  state: ItemState
  child?: ChildProcess
  stopping: null | 'pause' | 'cancel' | 'remove'
  converting?: boolean // the download is done, ffmpeg makes it fit for an old TV
  filename: string; resumed: boolean
  path: string; size: number; message: string; fix: Fix; percent: number
}
interface Job {
  id: string; url: string; options: FileOptions; folder: string
  batch: { title: string } | null
  items: Item[]
  state: JobState
  child?: ChildProcess
  stopping: null | 'pause' | 'cancel' | 'remove' | 'stop'
  converting?: boolean
  filename: string
  resumed: boolean
  live: boolean; wait: boolean
  title: string; thumbnail: string; site: string; domain: string
  path: string; size: number; percent: number
  historyId: string
}
const jobs = new Map<string, Job>()

const jobPatch = (j: Job, patch: Extract<ProgressEvent, { type: 'job' }>['patch']) => { if (typeof patch.percent === 'number') j.percent = patch.percent; send({ type: 'job', id: j.id, patch }); scheduleDock() }
const itemPatch = (j: Job, index: number, patch: Extract<ProgressEvent, { type: 'item' }>['patch']) => {
  if (typeof patch.percent === 'number') { const it = j.items.find((x) => x.index === index); if (it) it.percent = patch.percent }
  send({ type: 'item', id: j.id, index, patch }); scheduleDock()
}
function setState(j: Job, state: JobState, extra: Extract<ProgressEvent, { type: 'job' }>['patch'] = {}) { j.state = state; jobPatch(j, { state, ...extra }) }
function setItem(j: Job, it: Item, state: ItemState, extra: Extract<ProgressEvent, { type: 'item' }>['patch'] = {}) { it.state = state; itemPatch(j, it.index, { status: state, ...extra }) }

// ---- Dock / taskbar progress ----
let dockTimer: NodeJS.Timeout | null = null, errorFlashUntil = 0
function scheduleDock() {
  if (dockTimer) return
  dockTimer = setTimeout(() => { dockTimer = null; applyDock() }, 200)
}
function applyDock() {
  const flash = errorFlashUntil > Date.now()
  const plan = dockPlan(slots().map((s) => ({ state: s.state, percent: s.it ? s.it.percent : s.j.percent })), { errorFlash: flash })
  try {
    if (win && !win.isDestroyed()) {
      if (isWin(process.platform) && plan.mode !== 'none') win.setProgressBar(plan.progress, { mode: plan.mode })
      else win.setProgressBar(plan.progress)
    }
    if (process.platform === 'darwin') app.setBadgeCount(plan.badge)
  } catch { /* not supported here */ }
}

// ---- notifications ----
const liveNotes = new Set<Notification>()
const windowFocused = (): boolean => {
  const o = (globalThis as any).__vdFocus // tests set this to fake a window in the background
  return typeof o === 'boolean' ? o : !!win && !win.isDestroyed() && win.isFocused()
}
function notifyEnd(j: Job, state: 'done' | 'error' | 'cancelled') {
  const d = notifyDecision({
    enabled: loadSettings().notify, focused: windowFocused(), state, batch: !!j.batch, title: j.title || j.url,
    done: j.items.filter((i) => i.state === 'done').length, total: j.items.length
  })
  if (!d || !Notification.isSupported()) return
  try {
    const n = new Notification({ title: d.title, body: d.body, silent: false })
    liveNotes.add(n)
    n.on('click', () => {
      liveNotes.delete(n)
      if (!win || win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      if (!quiet) { win.show(); win.focus() }
      win.webContents.send('focusCard', j.id)
    })
    n.on('close', () => liveNotes.delete(n))
    n.show()
  } catch { /* ignore */ }
}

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
    id: j.batch ? (j.historyId ||= randomUUID()) : randomUUID(), title: j.title || j.url, url: j.url, site: j.site, domain: j.domain, thumbnail: j.thumbnail,
    path: state === 'done' ? (extra.path || j.path || j.folder) : '', size: state === 'done' ? j.size : 0, date: Date.now(),
    quality: qualityLabel(j.options, j.live), status: state
  }
  if (j.batch) e.count = j.items.filter((i) => i.state === 'done').length
  if (state === 'error' && extra.message) e.message = extra.message
  saveHistory(addEntry(getHistory(), e))
  notifyEnd(j, state)
  if (state === 'error' && isWin(process.platform)) { errorFlashUntil = Date.now() + 2500; setTimeout(applyDock, 2600) }
  scheduleDock()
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
  const container = containerOf(j.options) || extname(j.filename).slice(1)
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

// ---- Old TV: check the finished file and convert it when the TV cannot play it ----
const TV_FAILED = 'The video is saved, but it could not be converted for the TV.'
// What went wrong, in plain words. The details go to tv-errors.txt in the settings folder.
type TvStep = 'tools' | 'read' | 'convert' | 'check' | 'replace'
const TV_WHY: Record<TvStep, string> = {
  tools: 'A tool of this app is missing. Install the app again.',
  read: 'The app could not read the file.',
  convert: 'The conversion stopped with an error.',
  check: 'The new file did not pass the check.',
  replace: 'Another program uses the file. Close it and try again.'
}
function logTv(step: TvStep, file: string, detail: string) {
  const f = join(app.getPath('userData'), 'tv-errors.txt')
  try {
    if (sizeOf(f) > 500e3) rmSync(f, { force: true })
    appendFileSync(f, `${new Date().toISOString()} v${app.getVersion()} ${step}\n  ${file}\n  ${detail.trim().slice(-1500)}\n`)
  } catch { /* ignore */ }
}
type TvPatch = { percent: number; speed: string; eta: string; note: string }

// The graphics card encoder that works on this computer, or null. Tested once, at the start of the app. The Mac uses the processor.
let tvHardware: Promise<TvEncoder | null> | null = null
const findTvHardware = () => (tvHardware ??= (async () => {
  const ffmpeg = isWin(process.platform) ? findTool('ffmpeg') : null
  if (!ffmpeg) return null
  for (const e of TV_ENCODERS.slice(0, -1)) {
    if (await new Promise<boolean>((res) => { execFile(ffmpeg, tvEncoderTest(e), { windowsHide: true, timeout: 20000 }, (err) => res(!err)) })) return e
  }
  return null
})())

function fastStart(file: string): boolean {
  let fd = -1
  try {
    fd = openSync(file, 'r')
    return mp4FastStart((pos) => { const b = Buffer.alloc(16); return b.subarray(0, readSync(fd, b, 0, 16, pos)) })
  } catch { return true } finally { if (fd >= 0) closeSync(fd) }
}

// `who` is the job or the batch video. Its child is always the running tool, so cancel and quit work as in a download.
// The original file is replaced only after a full conversion and a check of the new file. `path` is the final file.
function makeTvFile(who: Job | Item, file: string, patch: (p: TvPatch) => void, end: (r: 'ok' | 'failed' | 'stopped', path: string, message: string) => void) {
  const ffmpeg = findTool('ffmpeg'), ffprobe = findTool('ffprobe')
  if (!ffmpeg || !ffprobe) { logTv('tools', file, ''); end('failed', file, `${TV_FAILED} ${TV_WHY.tools}`); return }
  who.converting = true
  let tmp = tvTempName(file), errText = '', message = ''
  const finish = (r: 'ok' | 'failed' | 'stopped', path = file) => {
    who.child = undefined; who.converting = false
    if (r !== 'ok') try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    end(r, path, message)
  }
  const fail = (step: TvStep, detail = errText) => { logTv(step, file, detail); message = `${TV_FAILED} ${TV_WHY[step]}`; finish('failed') }
  const run = (tool: string, args: string[], onOut: (s: string) => void, then: (ok: boolean) => void) => {
    let over = false
    errText = ''
    const once = (ok: boolean) => { if (over) return; over = true; if (who.stopping) finish('stopped'); else then(ok) }
    const child = spawn(tool, args, { stdio: ['ignore', 'pipe', 'pipe'], ...spawnOptions() })
    who.child = child
    child.stderr!.setEncoding('utf8').on('data', (s: string) => { errText = (errText + s).slice(-1500) })
    child.stdout!.setEncoding('utf8').on('data', onOut)
    child.on('error', (e) => { errText = String(e); once(false) })
    child.on('close', (code) => once(code === 0))
  }
  const check = (f: string, then: (p: TvPlan | null) => void) => {
    let json = ''
    run(ffprobe, [...TV_PROBE_ARGS, f], (s) => { json += s }, (ok) => {
      let plan: TvPlan | null = null
      try { if (ok) plan = tvPlan(JSON.parse(json), fastStart(f)) } catch { /* not readable */ }
      then(plan)
    })
  }
  check(file, (plan) => {
    if (!plan) return fail('read')
    if (tvReady(plan)) return finish('ok')
    const show = (percent: number, eta: string) => patch({ percent, speed: '', eta, note: 'Converting for TV' })
    // One attempt is an encoder, with or without the HDR color change. The next one runs when it fails.
    const convert = (attempts: [TvEncoder, boolean][]) => {
      const total = plan.duration, began = Date.now()
      const next = (step: TvStep, detail = errText) => (attempts.length > 1 ? convert(attempts.slice(1)) : fail(step, detail))
      show(0, '')
      let buf = ''
      run(ffmpeg, tvArgs(plan, file, tmp, ...attempts[0]), (s) => {
        buf += s; const lines = buf.split('\n'); buf = lines.pop() ?? ''
        for (const l of lines) {
          const at = tvProgress(l)
          if (at === null || !(at > 0) || !(total > 0)) continue
          const part = Math.min(1, at / total)
          show(part * 100, formatElapsed((Date.now() - began) / 1000 * (1 - part) / part))
        }
      }, (done) => {
        if (!done || sizeOf(tmp) === 0) return next('convert')
        check(tmp, (made) => {
          if (!tvVerified(plan, made)) return next('check', JSON.stringify({ before: plan, after: made }))
          const final = tvFinalName(file)
          // On Windows a virus scan or a preview can hold the file for a moment, so try for 10 seconds.
          const replace = (left: number) => {
            if (who.stopping) return finish('stopped')
            try { renameSync(tmp, final) } catch (e) {
              if (left > 0) setTimeout(() => replace(left - 1), 500)
              else fail('replace', String(e))
              return
            }
            if (final !== file) try { rmSync(file, { force: true }) } catch { /* still open on Windows */ }
            finish('ok', final)
          }
          replace(20)
        })
      })
    }
    const list = (encoders: TvEncoder[]): [TvEncoder, boolean][] => [
      ...encoders.map((e): [TvEncoder, boolean] => [e, plan.hdr]),
      // Last chance for HDR when ffmpeg cannot change the colors: the video plays, but looks pale.
      ...(plan.hdr ? [[softwareEncoder(), false] as [TvEncoder, boolean]] : [])
    ]
    if (plan.copyVideo) return convert(list([softwareEncoder()])) // the encoder is not used
    void findTvHardware().then((hw) => {
      if (who.stopping) return finish('stopped')
      convert(list(hw ? [hw, softwareEncoder()] : [softwareEncoder()]))
    })
  })
}

// Every download process the app may start: single videos and the videos of batches, in list order.
interface Slot { j: Job; it?: Item; state: string }
const slots = (): Slot[] => [...jobs.values()].flatMap((j): Slot[] => (j.batch ? j.items.map((it) => ({ j, it, state: it.state })) : [{ j, state: j.state }]))

function pump() {
  scheduleDock()
  const list = slots()
  if (updatePending && canInstallNow(list.map((s) => s.state))) { runUpdate(); return }
  for (const i of pickToStart(list.map((s) => s.state), loadSettings().maxParallel)) {
    const s = list[i]
    if (s.it) runItem(s.j, s.it)
    else runJob(s.j)
  }
}

function runJob(j: Job) {
  const ytdlp = ytdlpPath(), ffmpeg = findTool('ffmpeg')
  if (!ytdlp || !ffmpeg) { endJob(j, 'error', { message: missingToolsMessage() }); return }
  const st = loadSettings()
  const js = jsInfo()
  const args = buildArgs({
    url: j.url, options: j.options, folder: j.folder, ffmpeg, nodePath: js.path,
    jsRuntimeSupported: jsRuntimeSupported(ytdlp), resume: j.resumed,
    browser: st.browser, speedLimit: st.speedLimit, live: j.live ? { wait: j.wait } : undefined
  })
  ;(globalThis as any).__vdLastArgs = args // for tests
  j.state = 'running'; j.stopping = null
  jobPatch(j, { state: 'running', message: '', speed: '', eta: '', fix: '' })
  const child = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'], env: runtimeEnv(process.env, js.electronAsNode), ...spawnOptions() })
  j.child = child
  // Live recording: show the size and time from the files on disk.
  let ticker: NodeJS.Timeout | undefined, liveStart = 0
  if (j.live) ticker = setInterval(() => {
    const bytes = sizeOfStem(j.filename)
    if (bytes > 0 && !liveStart) liveStart = Date.now()
    jobPatch(j, { bytes, elapsed: liveStart ? (Date.now() - liveStart) / 1000 : 0 })
  }, 1000)
  let out = '', errAll = '', maxPct = 0, filePath = ''
  const onOut = (line: string) => {
    const p = parseLine(line)
    if (!p) return
    if (p.kind === 'meta') {
      j.filename = p.filename
      j.title = p.title || j.title; j.thumbnail = p.thumbnail || j.thumbnail; j.site = p.site || j.site; j.domain = p.domain || j.domain
      jobPatch(j, { title: p.title, thumbnail: p.thumbnail, site: p.site, domain: p.domain })
    } else if (p.kind === 'progress') {
      maxPct = Math.max(maxPct, p.percent)
      jobPatch(j, { percent: maxPct, speed: p.speed, eta: p.eta })
    } else if (p.kind === 'file') {
      filePath = p.path
      j.path = filePath
      j.size += sizeOf(filePath)
    }
  }
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString(); const lines = out.split('\n'); out = lines.pop() ?? ''
    lines.forEach(onOut)
  })
  child.stderr.on('data', (d: Buffer) => { errAll = (errAll + d.toString()).slice(-4000) })
  child.on('error', () => { if (ticker) clearInterval(ticker); j.child = undefined; endJob(j, 'error', { message: 'The download tool could not start.' }); pump() })
  // The file is saved. For an old TV it may still need a conversion.
  const saved = (f: string) => {
    const ok = () => { j.path = f || j.path; if (f) j.size = sizeOf(f); endJob(j, 'done', { percent: 100, path: f || j.folder, speed: '', eta: '', note: '', ...(j.live ? { bytes: j.size } : {}) }) }
    if (j.options.quality !== 'tv' || !f) { ok(); return }
    j.stopping = null; j.path = f
    makeTvFile(j, f, (p) => jobPatch(j, p), (r, made, message) => {
      if (r === 'stopped' && j.stopping === 'remove') jobs.delete(j.id)
      else if (r === 'stopped') endJob(j, 'cancelled', { speed: '', eta: '', note: '' })
      else if (r === 'failed') endJob(j, 'error', { message, speed: '', eta: '', note: '' })
      else { f = made; ok() }
      pump()
    })
  }
  child.on('close', (code) => {
    if (ticker) clearInterval(ticker)
    j.child = undefined
    if (j.stopping === 'remove') { jobs.delete(j.id); cleanPartials(j.folder, j.filename); pump(); return }
    if (j.stopping === 'cancel') {
      cleanPartials(j.folder, j.filename)
      endJob(j, 'cancelled', { speed: '', eta: '' })
    } else if (j.stopping === 'pause') {
      j.resumed = true
      setState(j, 'paused', { speed: '', eta: '' })
    } else if (j.stopping === 'stop') {
      // Recording was stopped on purpose: keep the file if there is one.
      const f = filePath && existsSync(filePath) ? filePath : findFinished(j.filename)
      if (f) saved(f)
      else if (isWin(process.platform)) {
        // Hard stop on Windows: try to turn the .part file(s) into a playable file.
        j.stopping = null
        void salvageRecording(j, ffmpeg).then((sv) => {
          if (sv) saved(sv)
          else { cleanPartials(j.folder, j.filename); endJob(j, 'error', { message: 'The recording was empty, so nothing was saved.', speed: '', eta: '' }) }
          pump()
        })
        return
      }
      else { cleanPartials(j.folder, j.filename); endJob(j, 'error', { message: 'The recording was empty, so nothing was saved.', speed: '', eta: '' }) }
    } else if (code === 0 || (filePath && existsSync(filePath))) {
      // A side step such as subtitles can fail after the video itself was saved. Keep the video.
      saved(filePath)
    } else {
      cleanPartials(j.folder, j.filename)
      endJob(j, 'error', { message: friendlyError(errAll, st.browser), fix: errorFix(errAll, st.browser), speed: '', eta: '' })
    }
    pump()
  })
}

// ---- batches: one process per video ----
const pad3 = (n: number) => String(n).padStart(3, '0')
// Removes the partial files of one video. Before its name is known, looks in the batch folder for its position.
function cleanItem(j: Job, it: Item) {
  if (it.filename) { cleanPartials(j.folder, it.filename); return }
  const dir = join(j.folder, siteFolderName(j.url) + (j.options.quality === 'tv' ? ' TV' : ''), batchFolderName(j.batch?.title ?? '', j.options.quality === 'tv'))
  try {
    for (const f of readdirSync(dir)) if (f.startsWith(`${pad3(it.index)} - `) && (/\.(part|ytdl)$/.test(f) || /\.f[\w-]+\.\w+(\.part)?$/.test(f))) rmSync(join(dir, f), { force: true })
  } catch { /* no folder yet */ }
}

// Works out the card state from its videos. Ends the card (and writes the history) when nothing is left to do.
function refreshGroup(j: Job) {
  const next = groupState(j.items.map((i) => i.state))
  if (!next) { jobs.delete(j.id); return }
  if (next === j.state) return
  if (next === 'done') endJob(j, 'done', { speed: '', eta: '', message: '' })
  else if (next === 'error' || next === 'cancelled') {
    const bad = j.items.find((i) => i.state === 'error')
    if (next === 'error') endJob(j, 'error', { message: bad?.message ?? '', fix: bad?.fix ?? '', speed: '', eta: '' })
    else endJob(j, 'cancelled', { speed: '', eta: '' })
  } else setState(j, next, { message: '', fix: '' })
}

function runItem(j: Job, it: Item) {
  const ytdlp = ytdlpPath(), ffmpeg = findTool('ffmpeg')
  if (!ytdlp || !ffmpeg) { const m = missingToolsMessage(); it.message = m; setItem(j, it, 'error', { message: m }); refreshGroup(j); return }
  const st = loadSettings()
  const js = jsInfo()
  const args = buildArgs({
    url: it.url || j.url, options: j.options, folder: j.folder, ffmpeg, nodePath: js.path,
    jsRuntimeSupported: jsRuntimeSupported(ytdlp), resume: it.resumed,
    batch: { title: j.batch?.title ?? 'Playlist', index: it.index, siteUrl: j.url, viaPlaylist: !it.url },
    browser: st.browser, speedLimit: st.speedLimit
  })
  ;(globalThis as any).__vdLastArgs = args // for tests
  it.stopping = null; it.message = ''; it.fix = ''
  setItem(j, it, 'running', { message: '', speed: '', eta: '' })
  refreshGroup(j)
  const child = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'], env: runtimeEnv(process.env, js.electronAsNode), ...spawnOptions() })
  it.child = child
  let out = '', errAll = '', maxPct = 0, filePath = ''
  const onOut = (line: string) => {
    const p = parseLine(line)
    if (!p) return
    if (p.kind === 'meta') {
      it.filename = p.filename
      if (p.thumbnail) itemPatch(j, it.index, { thumbnail: p.thumbnail })
      if (p.domain) { j.site = p.site || j.site; j.domain = p.domain; jobPatch(j, { domain: p.domain, site: p.site }) }
    } else if (p.kind === 'progress') {
      maxPct = Math.max(maxPct, p.percent)
      itemPatch(j, it.index, { percent: maxPct, speed: p.speed, eta: p.eta })
    } else if (p.kind === 'file') {
      filePath = p.path; it.path = p.path
      it.size = sizeOf(p.path); j.size += it.size
      j.path = dirname(p.path)
      jobPatch(j, { path: p.path })
    }
  }
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString(); const lines = out.split('\n'); out = lines.pop() ?? ''
    lines.forEach(onOut)
  })
  child.stderr.on('data', (d: Buffer) => { errAll = (errAll + d.toString()).slice(-4000) })
  child.on('error', () => {
    it.child = undefined
    it.message = 'The download tool could not start.'
    setItem(j, it, 'error', { message: it.message, speed: '', eta: '' }); refreshGroup(j); pump()
  })
  const saved = () => setItem(j, it, 'done', { percent: 100, speed: '', eta: '', note: '', path: it.path })
  child.on('close', (code) => {
    it.child = undefined
    const stop = it.stopping
    it.stopping = null
    if (stop === 'remove') { cleanItem(j, it); j.items = j.items.filter((x) => x !== it) }
    else if (stop === 'cancel') { cleanItem(j, it); setItem(j, it, 'cancelled', { percent: 0, speed: '', eta: '', message: '' }) }
    else if (stop === 'pause') { it.resumed = true; setItem(j, it, 'paused', { speed: '', eta: '' }) }
    else if (code === 0 || (filePath && existsSync(filePath))) {
      // A side step such as subtitles can fail after the video itself was saved. Keep the video.
      it.path = filePath || it.path
      if (j.options.quality === 'tv' && filePath) {
        makeTvFile(it, filePath, (p) => itemPatch(j, it.index, p), (r, made, message) => {
          const why = it.stopping
          it.stopping = null
          if (r === 'stopped' && why === 'remove') j.items = j.items.filter((x) => x !== it)
          else if (r === 'stopped') setItem(j, it, 'cancelled', { percent: 0, speed: '', eta: '', note: '', message: '' })
          else if (r === 'failed') { it.message = message; setItem(j, it, 'error', { message: it.message, speed: '', eta: '', note: '' }) }
          else { const n = sizeOf(made); j.size += n - it.size; it.size = n; it.path = made; jobPatch(j, { path: made }); saved() }
          refreshGroup(j); pump()
        })
        return
      }
      saved()
    } else {
      cleanItem(j, it)
      it.message = friendlyError(errAll, st.browser); it.fix = errorFix(errAll, st.browser)
      setItem(j, it, 'error', { message: it.message, speed: '', eta: '' })
    }
    refreshGroup(j)
    pump()
  })
}

// One command for one video. `refresh: false` lets a group command change many videos and refresh the card once.
function applyItem(j: Job, it: Item, cmd: ItemCmd, refresh = true) {
  if (it.stopping === 'remove' || !itemNext(it.state, cmd)) return
  if (cmd === 'pause' && it.converting) return // a conversion cannot continue later, so it runs to the end
  const live = it.state === 'running' && !!it.child
  if (cmd === 'pause') { if (live) { it.stopping = 'pause'; killTree(it.child) } else setItem(j, it, 'paused') }
  else if (cmd === 'resume') setItem(j, it, 'waiting')
  else if (cmd === 'retry') { it.resumed = false; it.message = ''; setItem(j, it, 'waiting', { percent: 0, message: '', speed: '', eta: '' }) }
  else if (cmd === 'cancel') {
    if (live) { it.stopping = 'cancel'; killTree(it.child) }
    else { cleanItem(j, it); setItem(j, it, 'cancelled', { percent: 0, speed: '', eta: '' }) }
  } else if (cmd === 'remove') {
    if (live) { it.stopping = 'remove'; killTree(it.child) }
    else { if (it.state !== 'done') cleanItem(j, it); j.items = j.items.filter((x) => x !== it) }
  }
  if (refresh) refreshGroup(j)
}

function controlItem(id: string, index: number, cmd: ItemCmd) {
  const j = jobs.get(id)
  const it = j?.items.find((x) => x.index === index)
  if (!j || !it) return
  applyItem(j, it, cmd)
  pump()
}

function enqueue(p: EnqueueRequest): { ok: true } | { ok: false; error: string } {
  if (typeof p?.id !== 'string' || typeof p?.url !== 'string' || !isHttpUrl(p.url)) return { ok: false, error: 'This does not look like a web link. Check it and try again.' }
  if (jobs.has(p.id)) return { ok: false, error: 'Already added.' }
  const options = normalizeOptions(p.options)
  const cut = validateCut(options.from, options.to)
  if (!cut.ok) return { ok: false, error: cut.error }
  let batch: Job['batch'] = null
  let items: Item[] = []
  if (p.playlist) {
    const idx = Array.isArray(p.playlist.indexes) ? p.playlist.indexes.filter((n) => Number.isInteger(n) && n > 0 && n < 100000).slice(0, 1000) : []
    if (!idx.length) return { ok: false, error: 'Pick at least one video.' }
    const ids = Array.isArray(p.playlist.ids) ? p.playlist.ids.map(String) : []
    const urls = Array.isArray(p.playlist.urls) ? p.playlist.urls.map(String) : []
    batch = { title: String(p.playlist.title ?? 'Playlist') }
    const seen = new Set<number>()
    idx.forEach((n, k) => {
      if (seen.has(n)) return
      seen.add(n)
      items.push({ index: n, id: ids[k] ?? '', url: isHttpUrl(urls[k] ?? '') ? urls[k].trim() : '', state: 'waiting', stopping: null, filename: '', resumed: false, path: '', size: 0, message: '', fix: '', percent: 0 })
    })
  }
  const m = (p.meta && typeof p.meta === 'object' ? p.meta : {}) as Record<string, unknown>
  const t = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : '')
  const j: Job = {
    id: p.id, url: p.url.trim(), options, folder: loadSettings().folder, batch, items, state: 'waiting', stopping: null, filename: '', resumed: false,
    live: p.live === true, wait: p.wait === true,
    title: batch ? batch.title : t(m.title), thumbnail: t(m.thumbnail), site: t(m.site), domain: t(m.domain), path: '', size: 0, percent: 0, historyId: ''
  }
  jobs.set(j.id, j)
  jobPatch(j, { state: 'waiting' })
  pump()
  return { ok: true }
}

// The user moved cards in the list (ids from the top of the list down). Waiting downloads start from the bottom up.
function reorder(ids: string[]) {
  const next = applyOrder([...jobs.keys()], startOrder(ids))
  const copy = new Map(jobs)
  jobs.clear()
  for (const id of next) jobs.set(id, copy.get(id)!)
}

function controlGroup(j: Job, action: ItemCmd) {
  for (const it of [...j.items]) applyItem(j, it, action, false)
  refreshGroup(j)
}

function control(id: string, action: 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'stop') {
  const pr = probes.get(id)
  if (pr) { killTree(pr); return }
  const j = jobs.get(id)
  if (!j) return
  if (j.batch) { if (action !== 'stop') { controlGroup(j, action); pump() } return }
  const live = j.state === 'running' && j.child
  if (j.converting && (action === 'pause' || action === 'stop')) return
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

// Files and folders from this session's downloads and the history.
function knownPaths(): string[] {
  const out: string[] = []
  for (const j of jobs.values()) {
    if (j.path) out.push(j.path)
    for (const it of j.items) if (it.path) out.push(it.path, dirname(it.path))
  }
  for (const e of getHistory()) if (e.path) out.push(e.path)
  return out
}

function createWindow() {
  win = new BrowserWindow({
    width: 560, height: 720, minWidth: 520, minHeight: 640, resizable: true,
    backgroundColor: '#141416',
    ...(quiet ? { show: false, opacity: 0, focusable: false, skipTaskbar: true } : {}),
    ...(isWin(process.platform)
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 56 }, icon: app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico') }
      : { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } }),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !quiet }
  })
  if (quiet) { win.setOpacity(0); win.setIgnoreMouseEvents(true); win.showInactive() }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  if (isWin(process.platform)) app.setAppUserModelId('local.personal.videodownloader')
  ipcMain.handle('getSettings', () => loadSettings())
  ipcMain.handle('setSettings', (_e, p: SettingsPatch) => {
    const cur = loadSettings(), n: Settings = { ...cur }
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    if ('maxParallel' in o) n.maxParallel = clampParallel(o.maxParallel, cur.maxParallel, 5)
    if ('speedLimit' in o) n.speedLimit = normalizeSpeed(o.speedLimit)
    if ('browser' in o) n.browser = effectiveBrowser(normalizeBrowser(o.browser))
    if ('catchLinks' in o) n.catchLinks = o.catchLinks === true
    if ('autoUpdate' in o) n.autoUpdate = o.autoUpdate === true
    if ('appAutoUpdate' in o) n.appAutoUpdate = o.appAutoUpdate === true
    if ('notify' in o) n.notify = o.notify === true
    if ('options' in o) n.options = normalizeOptions(o.options)
    saveSettings(n)
    if (n.maxParallel > cur.maxParallel) pump()
    if (n.autoUpdate && !cur.autoUpdate) autoCheck()
    if (n.appAutoUpdate !== cur.appAutoUpdate) applyAppAutoSetting()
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
  ipcMain.handle('reorder', (_e, ids: unknown) => { if (Array.isArray(ids) && ids.every((x) => typeof x === 'string')) reorder(ids.slice(0, 1000)) })
  ipcMain.handle('control', (_e, id: unknown, action: unknown) => {
    if (typeof id === 'string' && ['pause', 'resume', 'retry', 'cancel', 'remove', 'stop'].includes(action as string)) control(id, action as any)
  })
  ipcMain.handle('controlItem', (_e, id: unknown, index: unknown, action: unknown) => {
    if (typeof id === 'string' && Number.isInteger(index) && ['pause', 'resume', 'retry', 'cancel', 'remove'].includes(action as string)) controlItem(id, index as number, action as ItemCmd)
  })
  // Opens a file or folder the app downloaded in the default app. Anything else is refused.
  ipcMain.handle('openPath', async (_e, p: unknown) => {
    if (!isKnownPath(p, knownPaths())) return 'refused'
    if (!existsSync(p as string)) return 'missing'
    try { return (await shell.openPath(p as string)) ? 'error' : 'ok' } catch { return 'error' }
  })
  // Free bytes on the save folder's disk. -1 when unknown.
  ipcMain.handle('diskFree', (): number => {
    const fake = process.env['VD_FAKE_FREE_BYTES']
    if (fake !== undefined && fake !== '' && Number.isFinite(Number(fake))) return Number(fake)
    try { const s = statfsSync(loadSettings().folder); return Number(s.bavail) * Number(s.bsize) } catch { return -1 }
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
  ipcMain.handle('getAppUpdate', () => getAppUpdate())
  ipcMain.handle('checkAppUpdate', async () => { await checkAppUpdate(true); return getAppUpdate() })
  ipcMain.handle('downloadAppUpdate', () => { void downloadAppUpdate() })
  ipcMain.handle('installAppUpdate', () => installAppUpdate())
  ipcMain.handle('restartWhenIdle', (_e, on: unknown) => { setRestartWhenIdle(on === true) })
  initAppUpdate({ userData: app.getPath('userData'), auto: () => loadSettings().appAutoUpdate, states: () => slots().map((s) => s.state), send: (i: AppUpdateInfo) => { if (win && !win.isDestroyed()) win.webContents.send('appUpdate', i) } })
  refreshTool().then(autoCheck)
  setInterval(autoCheck, 3600e3)
  createWindow()
  void findTvHardware()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('before-quit', () => {
  for (const j of jobs.values()) for (const x of [j, ...j.items]) {
    x.stopping = 'cancel'; killTree(x.child)
    if (x.converting && x.path) try { rmSync(tvTempName(x.path), { force: true }) } catch { /* still open on Windows */ }
  }
  for (const c of probes.values()) killTree(c)
})
app.on('window-all-closed', () => app.quit())
