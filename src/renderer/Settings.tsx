import { motion } from 'motion/react'
import { browserOptions, isWin, WIN_BROWSER_HINT } from '../main/platform-ui'
import type { AppUpdateInfo, Browser, FileOptions, Settings, SettingsPatch, SpeedLimit, ToolInfo } from './types'
import { OptionsFields, TypeQuality } from './Options'
import { IBack, Seg, Stepper, Switch } from './ui'

export type Prefs = Pick<Settings, 'maxParallel' | 'speedLimit' | 'browser' | 'catchLinks' | 'autoUpdate' | 'appAutoUpdate' | 'notify'>

const SPEEDS: { id: string; label: string }[] = [{ id: '0', label: 'Off' }, { id: '1', label: '1' }, { id: '5', label: '5' }, { id: '10', label: '10' }, { id: '50', label: '50' }]
const BROWSERS: { id: Browser; label: string }[] = [
  { id: 'off', label: 'Off' }, { id: 'safari', label: 'Safari' }, { id: 'chrome', label: 'Chrome' }, { id: 'firefox', label: 'Firefox' }, { id: 'brave', label: 'Brave' }, { id: 'edge', label: 'Edge' }
]

function toolLine(t: ToolInfo | null): string {
  if (!t || t.source === 'none') return t ? 'yt-dlp was not found' : 'yt-dlp'
  return `yt-dlp ${t.version} · ${t.source === 'app' ? 'kept up to date by this app' : isWin(window.api.platform) ? 'included with this app' : 'from Homebrew'}`
}

function appLine(u: AppUpdateInfo | null): { text: string; bad: boolean } {
  if (!u) return { text: '', bad: false }
  switch (u.phase) {
    case 'checking': return { text: 'Checking…', bad: false }
    case 'downloading': return { text: `Downloading ${u.percent}%`, bad: false }
    case 'ready': return { text: `Version ${u.latest} is ready`, bad: false }
    case 'available': return { text: `Version ${u.latest} is available`, bad: false }
    case 'error': return { text: u.message, bad: true }
    case 'uptodate': return { text: 'Up to date', bad: false }
    default: return { text: '', bad: false }
  }
}

export function SettingsPanel({ appUp, onAppCheck, onAppDownload, onAppRestart, prefs, folder, options, tool, onPref, onOptions, onFolder, onCheck, onBack }: {
  appUp: AppUpdateInfo | null; onAppCheck: () => void; onAppDownload: () => void; onAppRestart: () => void
  prefs: Prefs; folder: string; options: FileOptions; tool: ToolInfo | null
  onPref: (p: SettingsPatch) => void; onOptions: (p: Partial<FileOptions>) => void; onFolder: () => void; onCheck: () => void; onBack: () => void
}) {
  const app = appLine(appUp)
  const appBusy = appUp?.phase === 'checking' || appUp?.phase === 'downloading'
  const busy = tool?.phase === 'checking' || tool?.phase === 'waiting'
  return (
    <motion.section className="panel" aria-label="Settings" initial={{ x: 36, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 36, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 38 }}>
      <header className="panel-head">
        <button className="back" onClick={onBack} aria-label="Back"><IBack /><span>Back</span></button>
        <h2>Settings</h2>
      </header>
      <div className="panel-body">
        <section className="s-block">
          <div className="s-top"><span className="s-label" id="s-folder">Save folder</span><button className="text-btn" onClick={onFolder}>Change</button></div>
          <div className="s-path" title={folder} aria-labelledby="s-folder">{folder}</div>
        </section>

        <section className="s-block">
          <div className="s-top"><span className="s-label" id="s-par">Downloads at the same time</span>
            <Stepper label="Downloads at the same time" value={prefs.maxParallel} min={1} max={5} onChange={(v) => onPref({ maxParallel: v })} /></div>
        </section>

        <section className="s-block">
          <div className="s-top"><span className="s-label">Speed limit</span><span className="s-unit">MB per second</span></div>
          <Seg id="s-speed" small label="Speed limit" value={String(prefs.speedLimit)} options={SPEEDS} onChange={(v) => onPref({ speedLimit: Number(v) as SpeedLimit })} />
        </section>

        <section className="s-block">
          <div className="s-top"><span className="s-label">Default options</span></div>
          <TypeQuality options={options} set={onOptions} idp="s-" audioPills={false} />
          <OptionsFields options={options} set={onOptions} idp="s-" />
        </section>

        <section className="s-block">
          <div className="s-top"><span className="s-label">Browser sign-in</span></div>
          <Seg id="s-browser" small label="Browser sign-in" value={prefs.browser} options={browserOptions(BROWSERS, window.api.platform)} onChange={(b) => onPref({ browser: b })} />
          <div className="s-help">Lets the app open private posts you can see in that browser.</div>
          {isWin(window.api.platform) && <div className="s-help">{WIN_BROWSER_HINT}</div>}
        </section>

        <section className="s-block">
          <div className="s-top"><span className="s-label">Catch copied links</span></div>
          <Seg id="s-catch" small label="Catch copied links" value={prefs.catchLinks ? 'on' : 'off'} options={[{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }]} onChange={(v) => onPref({ catchLinks: v === 'on' })} />
          <div className="s-help">Offers to download a link you copied. The clipboard is read only when you return to this window.</div>
        </section>

        <section className="s-block">
          <Switch label="Notify when done" checked={prefs.notify} onChange={(v) => onPref({ notify: v })} />
          <div className="s-help">Shows a message when a download finishes while this window is in the background.</div>
        </section>

        <section className="s-block" aria-label="App updates">
          <div className="s-top"><span className="s-label">App updates</span>
            <span className="s-unit" id="s-appver">Version {appUp?.current ?? ''}</span></div>
          <div className="s-top">
            <span className="s-help" role="status" id="s-appstatus" style={app.bad ? { color: '#ffb4a8' } : undefined}>{app.text}</span>
            <span className="s-actions">
              {appUp?.phase === 'available' && <button className="ghost small" onClick={onAppDownload}>Download</button>}
              {appUp?.phase === 'ready' && <button className="ghost small" onClick={onAppRestart}>Restart now</button>}
              <button className="ghost small" onClick={onAppCheck} disabled={appBusy}>Check now</button>
            </span>
          </div>
          <Switch label="Update the app automatically" checked={prefs.appAutoUpdate} onChange={(v) => onPref({ appAutoUpdate: v })} />
        </section>

        <section className="s-block" aria-label="Download tool">
          <div className="s-top"><span className="s-label">Download tool (yt-dlp)</span></div>
          <div className="s-top"><span className="s-help" id="s-tool">{toolLine(tool)}</span>
            <button className="ghost small" onClick={onCheck} disabled={busy}>{tool?.phase === 'checking' ? 'Checking' : 'Check for updates'}</button></div>
          <Switch label="Update automatically" checked={prefs.autoUpdate} onChange={(v) => onPref({ autoUpdate: v })} />
          {tool && tool.message && tool.phase !== 'idle' && <div className={`s-help${tool.phase === 'error' ? ' bad' : ''}`} role="status">{tool.message}</div>}
        </section>
      </div>
    </motion.section>
  )
}
