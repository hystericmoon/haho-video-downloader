import { formatBytes } from '../main/format'
import { formatDuration } from '../main/playlist'
import type { Fix, ProbeResult } from './types'
import { Badge } from './ui'

export type PreviewState =
  | { link: string; kind: 'loading' }
  | { link: string; kind: 'ready'; data: Exclude<ProbeResult, { kind: 'error' }> }
  | { link: string; kind: 'error'; message: string; fix?: Fix }

// What the link is, shown before anything is downloaded. The skeleton has the same size as the result.
export function Preview({ state, audio }: { state: PreviewState; audio: boolean }) {
  if (state.kind === 'loading') {
    return (
      <div className="preview" aria-busy="true" aria-label="Checking link">
        <div className="thumb pv-thumb"><div className="thumb-empty" /></div>
        <div className="body pv-body">
          <div className="sk sk-title thumb-empty" />
          <div className="sk sk-meta thumb-empty" />
        </div>
      </div>
    )
  }
  if (state.kind === 'error') {
    return (
      <div className="preview error" role="status">
        <div className="thumb pv-thumb"><div className="thumb-empty still" /></div>
        <div className="body pv-body"><div className="error-text pv-err">{state.message}</div></div>
      </div>
    )
  }
  const d = state.data
  const list = d.kind === 'playlist'
  const meta = list
    ? `Playlist · ${d.items.length}${d.capped ? '+' : ''} ${d.items.length === 1 ? 'video' : 'videos'}`
    : d.live === 'live' ? 'Live now' : d.live === 'upcoming' ? 'Starts later'
    : [d.duration !== null ? formatDuration(d.duration) : '', audio && d.sizes.audio ? `${formatBytes(d.sizes.audio)} audio` : ''].filter(Boolean).join(' · ')
  return (
    <div className="preview" role="status" aria-label="Link details">
      <div className="thumb pv-thumb">{d.thumbnail ? <img src={d.thumbnail} alt="" draggable={false} /> : <div className="thumb-empty still" />}</div>
      <div className="body pv-body">
        <div className="pv-title" title={d.title}>{d.title || 'Untitled'}</div>
        <div className="row badges"><Badge domain={d.domain} site={d.site} />{meta && <span className="meta pv-len">{meta}</span>}</div>
      </div>
    </div>
  )
}
