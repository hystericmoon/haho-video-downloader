import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { formatBytes } from '../main/format'
import { searchHistory } from '../main/history'
import type { HistoryView } from './types'
import { Badge, IClose, IconBtn, ICopy, IDownload, IFolder, ISearch, playable } from './ui'
import { revealLabel } from '../main/platform-ui'

const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function Row({ e, onAgain }: { e: HistoryView; onAgain: (url: string) => void }) {
  const [copied, setCopied] = useState(false)
  const [missing, setMissing] = useState(false)
  const gone = e.status === 'done' && (!e.exists || missing)
  const canPlay = e.status === 'done' && !gone && !!e.path
  const run = async () => { if ((await window.api.openPath(e.path)) === 'missing') setMissing(true) }
  const meta = e.status === 'done'
    ? [e.count ? `${e.count} ${e.count === 1 ? 'video' : 'videos'}` : '', e.size > 0 ? formatBytes(e.size) : '', e.quality].filter(Boolean)
    : [e.quality]
  return (
    <motion.li layout="position" className={`hrow ${e.status}`} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2 }}>
      <div className={`thumb hthumb${canPlay ? ' playable' : ''}`} {...playable(canPlay, e.count ? 'Open folder' : `Play ${e.title}`, run)}>{e.thumbnail ? <img src={e.thumbnail} alt="" draggable={false} loading="lazy" /> : <div className="thumb-empty still" />}</div>
      <div className="body">
        <div className={`title${canPlay && !e.count ? ' playable' : ''}`} title={e.title} {...playable(canPlay && !e.count, `Play ${e.title}`, run)}>{e.title}</div>
        <div className="row badges">
          <Badge domain={e.domain} site={e.site} />
          <span className="meta hmeta">{[when(e.date), ...meta].join(' · ')}</span>
        </div>
        {e.status !== 'done' && <div className={e.status === 'error' ? 'error-text' : 'meta'}>{e.status === 'error' ? (e.message || 'Failed') : 'Cancelled'}</div>}
        {gone && <div className="meta gone">File moved or deleted</div>}
      </div>
      <div className="actions hactions">
        {e.status === 'done' && (
          <span className={gone ? 'off' : ''}>
            <IconBtn tip={gone ? 'File moved or deleted' : revealLabel(window.api.platform)} onClick={() => { if (!gone) window.api.revealInFinder(e.path) }}><IFolder /></IconBtn>
          </span>
        )}
        <IconBtn tip={copied ? 'Copied' : 'Copy link'} onClick={() => { window.api.copyText(e.url); setCopied(true); setTimeout(() => setCopied(false), 1400) }}><ICopy /></IconBtn>
        <IconBtn tip="Download again" onClick={() => onAgain(e.url)}><IDownload /></IconBtn>
        <IconBtn tip="Remove from history" onClick={() => window.api.historyRemove(e.id)}><IClose /></IconBtn>
      </div>
    </motion.li>
  )
}

export function History({ onAgain }: { onAgain: (url: string) => void }) {
  const [list, setList] = useState<HistoryView[] | null>(null)
  const [q, setQ] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    const load = () => window.api.historyList().then(setList)
    load()
    return window.api.onHistory(load)
  }, [])
  const all = list ?? []
  const shown = searchHistory(all, q)
  return (
    <>
      <div className="h-head">
        <div className="glass pill field search">
          <span className="search-ico"><ISearch /></span>
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') } }}
            placeholder="Search history" spellCheck={false} aria-label="Search history" />
        </div>
        {all.length > 0 && (
          <div className="h-clear">
            {confirm
              ? <span className="confirm" role="group" aria-label="Clear all history">Clear all?
                  <button className="text-btn danger" onClick={() => { window.api.historyClear(); setConfirm(false); setQ('') }}>Yes</button>
                  <button className="text-btn" onClick={() => setConfirm(false)}>No</button></span>
              : <button className="text-btn" onClick={() => setConfirm(true)}>Clear history</button>}
          </div>
        )}
      </div>
      {list && all.length === 0 && <div className="empty">Your finished downloads show up here</div>}
      {list && all.length > 0 && shown.length === 0 && (
        <div className="empty" role="status">No downloads match &quot;{q.trim()}&quot; <button className="text-btn" onClick={() => setQ('')}>Clear search</button></div>
      )}
      <ul className="hlist">
        <AnimatePresence initial={false}>
          {shown.map((e) => <Row key={e.id} e={e} onAgain={onAgain} />)}
        </AnimatePresence>
      </ul>
    </>
  )
}
