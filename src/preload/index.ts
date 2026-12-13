import { contextBridge, ipcRenderer } from 'electron'
import type { AppUpdateInfo, ItemAction, EnqueueRequest, FileOptions, HistoryView, ProbeResult, ProgressEvent, Settings, SettingsPatch, ToolInfo } from '../main/types'

export type ControlAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'stop'
const sub = <T>(channel: string, cb: (e: T) => void) => {
  const h = (_: unknown, e: T) => cb(e)
  ipcRenderer.on(channel, h)
  return () => { ipcRenderer.removeListener(channel, h) }
}
const platform = process.platform
// Lets the stylesheet pick Windows or Mac rules.
window.addEventListener('DOMContentLoaded', () => { document.documentElement.classList.add(platform === 'win32' ? 'platform-win' : 'platform-mac') })
const api = {
  platform,
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('getSettings'),
  setSettings: (p: SettingsPatch): Promise<Settings> => ipcRenderer.invoke('setSettings', p),
  setOptions: (o: FileOptions): Promise<void> => ipcRenderer.invoke('setOptions', o),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('pickFolder'),
  probe: (id: string, url: string): Promise<ProbeResult> => ipcRenderer.invoke('probe', { id, url }),
  enqueue: (req: EnqueueRequest): Promise<{ ok: true } | { ok: false; error: string }> => ipcRenderer.invoke('enqueue', req),
  reorder: (ids: string[]): Promise<void> => ipcRenderer.invoke('reorder', ids),
  control: (id: string, action: ControlAction): Promise<void> => ipcRenderer.invoke('control', id, action),
  controlItem: (id: string, index: number, action: ItemAction): Promise<void> => ipcRenderer.invoke('controlItem', id, index, action),
  revealInFinder: (p: string): Promise<void> => ipcRenderer.invoke('revealInFinder', p),
  openPath: (p: string): Promise<'ok' | 'missing' | 'refused' | 'error'> => ipcRenderer.invoke('openPath', p),
  diskFree: (): Promise<number> => ipcRenderer.invoke('diskFree'),
  readClipboard: (): Promise<string> => ipcRenderer.invoke('readClipboard'),
  copyText: (t: string): Promise<void> => ipcRenderer.invoke('copyText', t),
  openFullDisk: (): Promise<void> => ipcRenderer.invoke('openFullDisk'),
  historyList: (): Promise<HistoryView[]> => ipcRenderer.invoke('historyList'),
  historyRemove: (id: string): Promise<void> => ipcRenderer.invoke('historyRemove', id),
  historyClear: (): Promise<void> => ipcRenderer.invoke('historyClear'),
  getToolInfo: (): Promise<ToolInfo> => ipcRenderer.invoke('getToolInfo'),
  checkUpdate: (): Promise<ToolInfo> => ipcRenderer.invoke('checkUpdate'),
  getAppUpdate: (): Promise<AppUpdateInfo> => ipcRenderer.invoke('getAppUpdate'),
  checkAppUpdate: (): Promise<AppUpdateInfo> => ipcRenderer.invoke('checkAppUpdate'),
  downloadAppUpdate: (): Promise<void> => ipcRenderer.invoke('downloadAppUpdate'),
  installAppUpdate: (): Promise<'restarting' | 'busy' | 'no-write' | 'none'> => ipcRenderer.invoke('installAppUpdate'),
  restartWhenIdle: (on: boolean): Promise<void> => ipcRenderer.invoke('restartWhenIdle', on),
  onAppUpdate: (cb: (i: AppUpdateInfo) => void) => sub('appUpdate', cb),
  onProgress: (cb: (e: ProgressEvent) => void) => sub('progress', cb),
  onTool: (cb: (t: ToolInfo) => void) => sub('tool', cb),
  onFocusCard: (cb: (id: string) => void) => sub('focusCard', cb),
  onHistory: (cb: () => void) => sub('history', cb)
}
contextBridge.exposeInMainWorld('api', api)
