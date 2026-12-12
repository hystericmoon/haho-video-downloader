import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { formatBytes, formatElapsed } from '../main/format'
import type { ControlAction, ItemView, JobView } from './types'
import { Badge, IChevron, IClose, IconBtn, IPause, IPlay, IRetry, IStop } from './ui'
import { revealLabel } from '../main/platform-ui'

export interface Card extends JobView { enqueued: boolean; expanded: boolean }
export interface CardActions { control: (id: string, a: ControlAction) => void; remove: (id: string) => void; toggle: (id: string) => void; wait: (id: string) => void }

const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } as const

function Percent({ value }: { value: number }) {
  const n = Math.round(value)
  return (
    <span className="percent" aria-label={`${n} percent`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={n} initial={{ y: 6, opacity: 0, scale: 0.9 }} animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: -6, opacity: 0 }} transition={{ duration: 0.18 }} style={{ display: 'inline-block' }}>{n}</motion.span>
      </AnimatePresence>%
    </span>
  )
}

function Check() {
  return (
    <svg className="check" viewBox="0 0 24 24" width="22" height="22" aria-label="Done">
      <motion.circle cx="12" cy="12" r="10" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4 }} />
      <motion.path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#7ee0a0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: 0.25, ease: 'easeOut' }} />
    </svg>
  )
}

function Actions({ c, a }: { c: Card; a: CardActions }) {
  const s = c.state
  return (
    <div className="actions">
      {(s === 'running' || s === 'waiting') && c.live !== 'live' && <IconBtn tip="Pause" onClick={() => a.control(c.id, 'pause')}><IPause /></IconBtn>}
      {s === 'paused' && <IconBtn tip="Resume" onClick={() => a.control(c.id, 'resume')}><IPlay /></IconBtn>}
      {(s === 'error' || s === 'cancelled') && <IconBtn tip="Retry" onClick={() => a.control(c.id, 'retry')}><IRetry /></IconBtn>}
      {(s === 'running' || s === 'waiting' || s === 'paused' || s === 'probing') &&
        <IconBtn tip="Cancel download" onClick={() => (s === 'probing' ? a.remove(c.id) : a.control(c.id, 'cancel'))}><IStop /></IconBtn>}
      {(s === 'done' || s === 'error' || s === 'cancelled' || s === 'upcoming') && <IconBtn tip="Remove from list" onClick={() => a.remove(c.id)}><IClose /></IconBtn>}
    </div>
  )
}

function Bar({ value, paused }: { value: number; paused?: boolean }) {
  return <div className={`bar${paused ? ' paused' : ''}`}><motion.div className="fill" animate={{ width: `${value}%` }} transition={{ duration: 0.25, ease: 'easeOut' }} /></div>
}

const itemCounts = (c: Card) => {
  const done = c.items.filter((i) => i.status === 'done').length
  const failed = c.items.filter((i) => i.status === 'error').length
  return { done, failed, total: c.items.length }
}

function Status({ c, a }: { c: Card; a: CardActions }) {
  const { done, failed, total } = itemCounts(c)
  const isGroup = c.kind === 'playlist'
  const count = isGroup ? `${done} of ${total} done${failed ? ` · ${failed} failed` : ''}` : ''
  if (c.state === 'upcoming') return (
    <div className="row meta"><span>Starts later</span>
      <button className="pill-btn" onClick={() => a.wait(c.id)}>Wait and record</button></div>
  )
  if (c.state === 'running' && c.live === 'live') return (
    <div className="row meta">
      {c.bytes > 0
        ? <span className="live-info">Recording · <span className="live-time">{formatElapsed(c.elapsed)}</span> · <span className="live-size">{formatBytes(c.bytes)}</span></span>
        : <span>Waiting for the stream to start</span>}
      <button className="pill-btn stop" onClick={() => a.control(c.id, 'stop')}>Stop recording</button>
    </div>
  )
  if (c.state === 'waiting') return <div className="meta">{['Waiting', count].filter(Boolean).join(' · ')}</div>
  if (c.state === 'paused') return <div className="row meta"><span>{['Paused', count].filter(Boolean).join(' · ')}</span>{c.percent > 0 && <Percent value={c.percent} />}</div>
  if (c.state === 'probing') return <div className="meta">Checking link</div>
  if (c.state === 'running') {
    const left = [c.speed, c.eta && `${c.eta} left`].filter(Boolean).join(' · ')
    return <div className="row meta"><span>{isGroup ? [count, c.speed].filter(Boolean).join(' · ') : left || 'Starting'}</span><Percent value={c.percent} /></div>
  }
  if (c.state === 'done') return (
    <div className="row meta"><span className="ok"><Check /> {isGroup ? count : 'Saved'}</span>
      <button className="text-btn" onClick={() => window.api.revealInFinder(c.path)}>{revealLabel(window.api.platform)}</button></div>
  )
  if (c.state === 'cancelled') return <div className="meta">Cancelled{isGroup && done ? ` · ${count}` : ''}</div>
  return (
    <div className="error-text">{c.message}{isGroup && done ? ` (${count})` : ''}
      {c.fix === 'fulldisk' && <> <button className="text-btn" onClick={() => window.api.openFullDisk()}>Open Full Disk Access</button></>}
    </div>
  )
}

function SubRow({ it }: { it: ItemView }) {
  return (
    <li className={`sub ${it.status}`}>
      <span className="sub-n">{it.index}</span>
      <span className="sub-t" title={it.title}>{it.title}</span>
      <span className="sub-s">
        {it.status === 'running' && <Percent value={it.percent} />}
        {it.status === 'done' && <span className="ok">Done</span>}
        {it.status === 'error' && <span className="error-text">Failed</span>}
      </span>
      {it.status === 'running' && <div className="sub-bar"><Bar value={it.percent} /></div>}
      {it.status === 'error' && <div className="sub-reason error-text">{it.message}</div>}
    </li>
  )
}

export function JobCard({ c, a }: { c: Card; a: CardActions }) {
  const reduce = useReducedMotion()
  const group = c.kind === 'playlist'
  const showBar = (c.state === 'running' && c.live !== 'live') || c.state === 'paused' || (group && c.state === 'waiting' && c.percent > 0)
  const title = c.title || (c.state === 'error' ? 'Could not download' : 'Getting video details')
  const err = c.state === 'error'
  return (
    <motion.li layout="position" className={`card ${c.state}${group ? ' group' : ''}`}
      initial={{ opacity: 0, y: -14, filter: 'blur(6px)' }}
      animate={err ? { opacity: 1, y: 0, filter: 'blur(0px)', x: [0, -6, 6, -4, 4, 0] } : { opacity: 1, y: 0, filter: 'blur(0px)', x: 0 }}
      exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)' }} transition={{ ...spring, x: { duration: 0.4 } }}>
      <div className="card-main">
        <div className="thumb">{c.thumbnail ? <img src={c.thumbnail} alt="" draggable={false} /> : <div className="thumb-empty" />}</div>
        <div className="body">
          <div className="row">
            <div className="title" title={title}>{title}</div>
            <Actions c={c} a={a} />
          </div>
          <div className="row badges"><Badge domain={c.domain} site={c.site} />
            {c.live === 'live' && (c.state === 'running' || c.state === 'waiting') && <span className="live-badge"><i className="live-dot" />Live</span>}
            {group && <button className="text-btn expand" aria-expanded={c.expanded} aria-label={c.expanded ? 'Hide videos' : 'Show videos'} onClick={() => a.toggle(c.id)}>
              {c.expanded ? 'Hide videos' : 'Show videos'} <motion.span className="chev" animate={{ rotate: c.expanded ? 180 : 0 }} transition={{ duration: reduce ? 0 : 0.2 }}><IChevron /></motion.span></button>}
          </div>
          {showBar && <Bar value={c.percent} paused={c.state === 'paused'} />}
          <Status c={c} a={a} />
        </div>
      </div>
      {group && (
        <AnimatePresence initial={false}>
          {c.expanded && (
            <motion.ul className="subs" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.28, ease: [0.32, 0.72, 0, 1] }}>
              {c.items.map((it) => <SubRow key={it.index} it={it} />)}
            </motion.ul>
          )}
        </AnimatePresence>
      )}
    </motion.li>
  )
}
