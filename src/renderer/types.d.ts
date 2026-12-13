import type { AppUpdateInfo, ItemAction, EnqueueRequest, FileOptions, HistoryView, ProbeResult, ProgressEvent, Settings, SettingsPatch, ToolInfo } from '../main/types'
export type * from '../main/types'
export type ControlAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'stop'
declare global {
  interface Window {
    api: {
      platform: string
      getSettings(): Promise<Settings>
      setSettings(p: SettingsPatch): Promise<Settings>
      setOptions(o: FileOptions): Promise<void>
      pickFolder(): Promise<string | null>
      probe(id: string, url: string): Promise<ProbeResult>
      enqueue(req: EnqueueRequest): Promise<{ ok: true } | { ok: false; error: string }>
      reorder(ids: string[]): Promise<void>
      control(id: string, action: ControlAction): Promise<void>
      controlItem(id: string, index: number, action: ItemAction): Promise<void>
      revealInFinder(p: string): Promise<void>
      openPath(p: string): Promise<'ok' | 'missing' | 'refused' | 'error'>
      diskFree(): Promise<number>
      readClipboard(): Promise<string>
      copyText(t: string): Promise<void>
      openFullDisk(): Promise<void>
      historyList(): Promise<HistoryView[]>
      historyRemove(id: string): Promise<void>
      historyClear(): Promise<void>
      getToolInfo(): Promise<ToolInfo>
      checkUpdate(): Promise<ToolInfo>
      getAppUpdate(): Promise<AppUpdateInfo>
      checkAppUpdate(): Promise<AppUpdateInfo>
      downloadAppUpdate(): Promise<void>
      installAppUpdate(): Promise<'restarting' | 'busy' | 'no-write' | 'none'>
      restartWhenIdle(on: boolean): Promise<void>
      onAppUpdate(cb: (i: AppUpdateInfo) => void): () => void
      onProgress(cb: (e: ProgressEvent) => void): () => void
      onTool(cb: (t: ToolInfo) => void): () => void
      onFocusCard(cb: (id: string) => void): () => void
      onHistory(cb: () => void): () => void
    }
  }
}
