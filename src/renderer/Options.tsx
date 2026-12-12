import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { validateCut } from '../main/args'
import type { FileOptions, Quality } from './types'
import { IChevron, Seg, Switch } from './ui'

export const QUALITY_OPTIONS: { id: Quality; label: string }[] = [
  { id: 'best', label: 'Best' }, { id: '4k', label: '4K' }, { id: '1080', label: '1080p' }, { id: '720', label: '720p' }, { id: 'audio', label: 'Audio' }
]

export function summary(o: FileOptions): string {
  const p: string[] = [o.quality === 'audio' ? o.audioFormat.toUpperCase() : o.videoFormat.toUpperCase()]
  if (o.subs !== 'off') p.push('Subtitles')
  if (o.extras) p.push('Cover')
  if (o.sponsor) p.push('Skip sponsors')
  if (o.from.trim() || o.to.trim()) p.push('Cut')
  return p.join(' · ')
}

// The option fields. Used by the accordion on the main screen and by Settings, so both share one state.
export function OptionsFields({ options, set, idp = '' }: { options: FileOptions; set: (p: Partial<FileOptions>) => void; idp?: string }) {
  const cut = validateCut(options.from, options.to)
  const audio = options.quality === 'audio'
  return (
    <div className="opt-inner">
      {audio
        ? <div className="opt-row"><span className="opt-label">Audio format</span>
            <Seg id={`${idp}af`} small label="Audio format" value={options.audioFormat} onChange={(v) => set({ audioFormat: v })}
              options={[{ id: 'mp3', label: 'MP3' }, { id: 'm4a', label: 'M4A' }, { id: 'flac', label: 'FLAC' }]} /></div>
        : <div className="opt-row"><span className="opt-label">Video format</span>
            <Seg id={`${idp}vf`} small label="Video format" value={options.videoFormat} onChange={(v) => set({ videoFormat: v })}
              options={[{ id: 'mp4', label: 'MP4' }, { id: 'mkv', label: 'MKV' }]} /></div>}
      <div className="opt-row"><span className="opt-label">Subtitles</span>
        <Seg id={`${idp}sub`} small label="Subtitles" value={options.subs} onChange={(v) => set({ subs: v })}
          options={[{ id: 'off', label: 'Off' }, { id: 'file', label: 'Save as file' }, { id: 'embed', label: 'Put inside video' }]} /></div>
      {options.subs !== 'off' && (
        <div className="opt-row"><label className="opt-label" htmlFor={`${idp}sublang`}>Language</label>
          <input id={`${idp}sublang`} className="glass pill small-input" value={options.subLangs} onChange={(e) => set({ subLangs: e.target.value })}
            onBlur={() => !options.subLangs.trim() && set({ subLangs: 'en' })} placeholder="en" spellCheck={false} aria-describedby={`${idp}sublang-help`} />
          <span id={`${idp}sublang-help`} className="opt-help">Use “all” for every language</span></div>
      )}
      <Switch label="Add cover and details" checked={options.extras} onChange={(v) => set({ extras: v })} />
      <Switch label="Skip sponsor parts (YouTube)" checked={options.sponsor} onChange={(v) => set({ sponsor: v })} />
      <Switch label="Record live streams from the start (YouTube)" checked={options.liveFromStart} onChange={(v) => set({ liveFromStart: v })} />
      <div className="opt-row"><span className="opt-label">Cut a part</span>
        <div className="cut">
          <input aria-label="From" className="glass pill small-input" placeholder="From 0:00" value={options.from} onChange={(e) => set({ from: e.target.value })} spellCheck={false} />
          <span className="dash">to</span>
          <input aria-label="To" className="glass pill small-input" placeholder="To 1:30" value={options.to} onChange={(e) => set({ to: e.target.value })} spellCheck={false} />
        </div></div>
      {!cut.ok && <div className="hint cut-error" role="status">{cut.error}</div>}
    </div>
  )
}

export function OptionsPanel({ open, onToggle, options, set }: { open: boolean; onToggle: () => void; options: FileOptions; set: (p: Partial<FileOptions>) => void }) {
  const reduce = useReducedMotion()
  const dur = reduce ? 0 : 0.28
  return (
    <div className="options">
      <button className="opt-head" onClick={onToggle} aria-expanded={open} aria-controls="opt-body">
        <span>Options</span>
        <span className="opt-sum">{summary(options)}</span>
        <motion.span className="chev" animate={{ rotate: open ? 180 : 0 }} transition={{ duration: dur }}><IChevron /></motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id="opt-body" className="opt-body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: dur, ease: [0.32, 0.72, 0, 1] }}>
            <OptionsFields options={options} set={set} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
