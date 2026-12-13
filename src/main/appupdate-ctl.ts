// Runs the app's own updates: electron-updater on Windows, appupdate.ts on Mac.
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appRootOf, appUpdateErrorMessage, buildInstallScript, canReplaceApp, downloadAndPrepare, getJson, pickAppAssets, plistValue, READ_ONLY_MESSAGE, RELEASE_FEED, restartDecision, updateDir } from './appupdate'
import type { AppAssets, Prepared } from './appupdate'
import type { AppUpdateInfo } from './types'

interface Deps { userData: string; auto: () => boolean; states: () => string[]; send: (i: AppUpdateInfo) => void }

const isWin = process.platform === 'win32'
const feed = () => process.env['VD_UPDATE_FEED'] ?? ''
let deps: Deps
let info: AppUpdateInfo = { current: '', latest: '', phase: 'idle', percent: 0, message: '', waiting: false }
let assets: AppAssets | null = null
let prepared: Prepared | null = null
let busy = false, installStarted = false
let winUpdater: any = null
let waitTimer: ReturnType<typeof setInterval> | null = null

const set = (p: Partial<AppUpdateInfo>) => { info = { ...info, ...p }; deps.send(info) }
export const getAppUpdate = () => info

export function initAppUpdate(d: Deps) {
  deps = d
  info.current = app.getVersion()
  const delay = Number(process.env['VD_UPDATE_DELAY_MS']) || 10000
  // Background checks stay quiet. Only the check button shows errors.
  if (!process.env['VD_NO_UPDATE'] || feed()) {
    setTimeout(() => { void checkAppUpdate(false) }, delay)
    setInterval(() => { void checkAppUpdate(false) }, 6 * 3600e3)
  }
  app.on('before-quit', () => { if (!isWin && prepared && !installStarted) startMacInstall(false) })
}

async function winInit() {
  if (winUpdater) return winUpdater
  const { autoUpdater } = await import('electron-updater')
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.autoDownload = deps.auto()
  autoUpdater.on('update-available', (i: any) => set({ phase: deps.auto() ? 'downloading' : 'available', latest: i.version, percent: 0, message: '' }))
  autoUpdater.on('update-not-available', () => set({ phase: 'uptodate', latest: '', message: '' }))
  autoUpdater.on('download-progress', (p: any) => set({ phase: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i: any) => set({ phase: 'ready', latest: i.version, percent: 100 }))
  winUpdater = autoUpdater
  return autoUpdater
}

export async function checkAppUpdate(manual: boolean) {
  if (busy || info.phase === 'downloading' || info.phase === 'ready') return
  busy = true
  set({ phase: 'checking', message: '' })
  try {
    if (isWin) {
      // electron-updater only works in an installed app.
      if (!app.isPackaged) { set({ phase: 'uptodate' }); return }
      const u = await winInit()
      u.autoDownload = deps.auto()
      await u.checkForUpdates()
      if (info.phase === 'checking') set({ phase: 'uptodate' })
      return
    }
    const rel = await getJson(feed() || RELEASE_FEED)
    assets = pickAppAssets(rel, app.getVersion(), feed())
    if (!assets) { set({ phase: 'uptodate', latest: '' }); return }
    set({ latest: assets.version })
    if (!deps.auto()) { set({ phase: 'available' }); return }
    await macDownload()
  } catch (e) {
    set(manual ? { phase: 'error', message: appUpdateErrorMessage(e) } : { phase: 'idle', message: '' })
  } finally { busy = false }
}

async function macRoot(): Promise<{ root: string; id: string } | null> {
  const root = appRootOf(process.execPath)
  if (!root) return null
  try { return { root, id: await plistValue(join(root, 'Contents', 'Info.plist'), 'CFBundleIdentifier') } } catch { return null }
}

async function macDownload() {
  if (!assets) return
  const r = await macRoot()
  if (!r) throw new Error('root')
  if (!canReplaceApp(r.root)) { set({ phase: 'error', message: READ_ONLY_MESSAGE }); return }
  set({ phase: 'downloading', percent: 0 })
  try {
    prepared = await downloadAndPrepare(assets, deps.userData, r.id, (p) => { if (p !== info.percent) set({ percent: p }) })
    set({ phase: 'ready', percent: 100 })
  } catch (e) {
    prepared = null
    set({ phase: 'error', message: appUpdateErrorMessage(e), latest: '' })
  }
}

// Settings "Download" button when automatic updates are off.
export async function downloadAppUpdate() {
  if (info.phase !== 'available' || busy) return
  busy = true
  try {
    if (isWin) { set({ phase: 'downloading', percent: 0 }); await (await winInit()).downloadUpdate() }
    else await macDownload()
  } catch (e) { set({ phase: 'error', message: appUpdateErrorMessage(e) }) } finally { busy = false }
}

function startMacInstall(reopen: boolean): boolean {
  if (!prepared || installStarted || !app.isPackaged) return false
  const root = appRootOf(process.execPath)
  if (!root || !canReplaceApp(root)) return false
  installStarted = true
  const script = join(updateDir(deps.userData), 'install.sh')
  writeFileSync(script, buildInstallScript({ pid: process.pid, appPath: root, newPath: prepared.newPath, cleanupDir: updateDir(deps.userData), reopen }))
  chmodSync(script, 0o755)
  spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }).unref()
  return true
}

function installNow(): 'restarting' | 'no-write' {
  if (isWin) { winUpdater?.quitAndInstall(true, true); return 'restarting' }
  const root = appRootOf(process.execPath)
  if (root && !canReplaceApp(root)) { set({ phase: 'error', message: READ_ONLY_MESSAGE }); return 'no-write' }
  if (startMacInstall(true)) app.quit() // an unpackaged run (tests) never replaces the running app
  return 'restarting'
}

export function installAppUpdate(): 'restarting' | 'busy' | 'no-write' | 'none' {
  if (info.phase !== 'ready') return 'none'
  if (restartDecision(deps.states()) === 'ask') return 'busy'
  return installNow()
}

// "Restart when done": install as soon as no download runs.
export function setRestartWhenIdle(on: boolean) {
  if (waitTimer) { clearInterval(waitTimer); waitTimer = null }
  set({ waiting: on && info.phase === 'ready' })
  if (!info.waiting) return
  waitTimer = setInterval(() => {
    if (restartDecision(deps.states()) === 'restart') { if (waitTimer) clearInterval(waitTimer); waitTimer = null; set({ waiting: false }); installNow() }
  }, 2000)
}

export function applyAppAutoSetting() {
  if (winUpdater) winUpdater.autoDownload = deps.auto()
  if (deps.auto() && info.phase === 'available') void downloadAppUpdate()
}
