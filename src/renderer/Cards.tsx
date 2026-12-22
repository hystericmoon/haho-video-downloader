import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'motion/react'
import { useRef, useState } from 'react'
import { dirOf, displaySpeed, formatBytes, formatElapsed, placeLabel } from '../main/format'
import { formatSpeed, sortRows, summarize, summaryText } from '../main/queue'
import type { BatchSummary } from '../main/queue'
import type { ControlAction, ItemAction, ItemView, JobView } from './types'
import { Badge, IChevron, IClose, IconBtn, IGrip, IPause, IPlay, IRetry, IStop, playable } from './ui'
import { revealLabel } from '../main/platform-ui'

export interface Card extends JobView { enqueued: boolean; expanded: boolean }
export interface CardActions { move: (id: string, delta: number) => void; dragStart: (id: string) => void; dragMove: (id: string, el: HTMLElement) => void; dragEnd: () => void; control: (id: string, a: ControlAction) => void; controlItem: (id: string, index: number, a: ItemAction) => void; remove: (id: string) => void; toggle: (id: string) => void; wait: (id: string) => void; play: (key: string, path: string) => void; gone: (key: string) => boolean }

const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } as const

function Percent({ value }: { value: number }) {
  const reduce = useReducedMotion()
  const n = Math.round(value)
  // A clipped box with a fixed height: the old number leaves upward and the new one comes in from below, inside the box.
  return (
    <span className="percent" aria-label={`${n} percent`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={n} className="dig" initial={{ y: '100%', opacity: 0 }} animate={{ y: '0%', opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }} transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}>{n}</motion.span>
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

function Actions({ c, a, sum }: { c: Card; a: CardActions; sum: BatchSummary | null }) {
  const s = c.state
  if (sum) {
    const active = sum.running + sum.waiting + sum.paused > 0
    return (
      <div className="actions">
        {sum.running + sum.waiting > 0 && <IconBtn tip="Pause all" onClick={() => a.control(c.id, 'pause')}><IPause /></IconBtn>}
        {sum.paused > 0 && <IconBtn tip="Resume all" onClick={() => a.control(c.id, 'resume')}><IPlay /></IconBtn>}
        {active && <IconBtn tip="Cancel all" onClick={() => a.control(c.id, 'cancel')}><IStop /></IconBtn>}
        {!active && <IconBtn tip="Remove from list" onClick={() => a.remove(c.id)}><IClose /></IconBtn>}
      </div>
    )
  }
  return (
    <div className="actions">
      {(s === 'running' || s === 'waiting') && c.live !== 'live' && !c.note && <IconBtn tip="Pause" onClick={() => a.control(c.id, 'pause')}><IPause /></IconBtn>}
      {s === 'paused' && <IconBtn tip="Resume" onClick={() => a.control(c.id, 'resume')}><IPlay /></IconBtn>}
      {(s === 'error' || s === 'cancelled') && <IconBtn tip="Retry" onClick={() => a.control(c.id, 'retry')}><IRetry /></IconBtn>}
      {(s === 'running' || s === 'waiting' || s === 'paused' || s === 'probing') &&
        <IconBtn tip="Cancel download" onClick={() => (s === 'probing' ? a.remove(c.id) : a.control(c.id, 'cancel'))}><IStop /></IconBtn>}
      {(s === 'done' || s === 'error' || s === 'cancelled' || s === 'upcoming') && <IconBtn tip="Remove from list" onClick={() => a.remove(c.id)}><IClose /></IconBtn>}
    </div>
  )
}

function Bar({ value, paused }: { value: number; paused?: boolean }) {
  const reduce = useReducedMotion()
  return <div className={`bar${paused ? ' paused' : ''}`}><motion.div className="fill" initial={false} animate={{ width: `${value}%` }} transition={{ duration: reduce ? 0 : 0.35, ease: 'easeOut' }} /></div>
}

function Status({ c, a, sum, place }: { c: Card; a: CardActions; sum: BatchSummary | null; place?: number }) {
  if (sum) return <GroupStatus c={c} a={a} sum={sum} />
  if (c.state === 'upcoming') return (
    <div className="row meta"><span>Starts later</span>
      <button className="pill-btn" onClick={() => a.wait(c.id)}>Wait and record</button></div>
  )
  if (c.state === 'running' && c.live === 'live' && !c.note) return (
    <div className="row meta">
      {c.bytes > 0
        ? <span className="live-info">Recording · <span className="live-time">{formatElapsed(c.elapsed)}</span> · <span className="live-size">{formatBytes(c.bytes)}</span></span>
        : <span>Waiting for the stream to start</span>}
      <button className="pill-btn stop" onClick={() => a.control(c.id, 'stop')}>Stop recording</button>
    </div>
  )
  if (c.state === 'waiting') return <div className="meta">{place ? `Waiting · ${placeLabel(place)}` : 'Waiting'}</div>
  if (c.state === 'paused') return <div className="row meta"><span>Paused</span>{c.percent > 0 && <Percent value={c.percent} />}</div>
  if (c.state === 'probing') return <div className="meta">Checking link</div>
  if (c.state === 'running') {
    const left = [c.note, displaySpeed(c.speed), c.eta && `${c.eta} left`].filter(Boolean).join(' · ')
    return <div className="row meta"><span>{left || 'Starting'}</span><Percent value={c.percent} /></div>
  }
  if (c.state === 'done') return (
    <div className="row meta">
      {a.gone(c.id) ? <span className="gone">File moved or deleted</span> : <span className="ok"><Check /> Saved</span>}
      <span className="done-acts">
        {!a.gone(c.id) && c.path && <IconBtn tip="Play" onClick={() => a.play(c.id, c.path)}><IPlay /></IconBtn>}
        <button className="text-btn" onClick={() => window.api.revealInFinder(c.path)}>{revealLabel(window.api.platform)}</button>
      </span></div>
  )
  if (c.state === 'cancelled') return <div className="meta">Cancelled</div>
  return (
    <div className="error-text">{c.message}
      {c.fix === 'fulldisk' && <> <button className="text-btn" onClick={() => window.api.openFullDisk()}>Open Full Disk Access</button></>}
    </div>
  )
}

// The status of a batch: counts, combined speed and time left, and a button for the videos that did not finish.
function GroupStatus({ c, a, sum }: { c: Card; a: CardActions; sum: BatchSummary }) {
  const text = summaryText(sum)
  const retryable = sum.failed + sum.cancelled
  const info = [formatSpeed(sum.speed), sum.etaSec !== null && sum.running ? `${formatElapsed(sum.etaSec)} left` : ''].filter(Boolean).join(' · ')
  const showPct = c.state === 'running' || c.state === 'paused' || (c.state === 'waiting' && sum.percent > 0)
  return (
    <>
      <div className="row meta">
        {c.state === 'done' ? (a.gone(c.id) ? <span className="gone">File moved or deleted</span> : <span className="ok sum"><Check /> {text}</span>) : <span className="sum">{text}</span>}
        {showPct && <Percent value={sum.percent} />}
        {c.state === 'done' && <button className="text-btn" onClick={() => window.api.revealInFinder(c.path)}>{revealLabel(window.api.platform)}</button>}
      </div>
      {c.state === 'error' && <div className="error-text">{c.message}{c.fix === 'fulldisk' && <> <button className="text-btn" onClick={() => window.api.openFullDisk()}>Open Full Disk Access</button></>}</div>}
      {(info || retryable > 0) && (
        <div className="row meta"><span>{info}</span>
          {retryable > 0 && <button className="pill-btn" onClick={() => a.control(c.id, 'retry')}>Retry failed</button>}</div>
      )}
    </>
  )
}

function SubRow({ c, it, a }: { c: Card; it: ItemView; a: CardActions }) {
  const reduce = useReducedMotion()
  const st = it.status
  const act = (x: ItemAction) => () => a.controlItem(c.id, it.index, x)
  const key = `${c.id}:${it.index}`
  const canPlay = st === 'done' && !!it.path && !a.gone(key)
  const run = () => a.play(key, it.path)
  const left = st === 'running' ? [it.note, displaySpeed(it.speed), it.eta && `${it.eta} left`].filter(Boolean).join(' · ') || 'Starting'
    : st === 'waiting' ? 'Waiting' : st === 'paused' ? 'Paused' : st === 'cancelled' ? 'Cancelled' : ''
  return (
    <motion.li layout={reduce ? false : 'position'} className={`sub ${st}`}
      initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.97 }}
      transition={reduce ? { duration: 0 } : { layout: spring, opacity: { duration: 0.2 } }}>
      <div className={`sub-thumb${canPlay ? ' playable' : ''}`} {...playable(canPlay, `Play ${it.title}`, run)}>{it.thumbnail ? <img src={it.thumbnail} alt="" draggable={false} /> : <div className="thumb-empty" />}</div>
      <div className="sub-body">
        <div className="sub-top"><span className="sub-n">{it.index}</span><span className={`sub-t${canPlay ? ' playable' : ''}`} title={it.title} {...playable(canPlay, `Play ${it.title}`, run)}>{it.title}</span></div>
        {(st === 'running' || st === 'paused') && <Bar value={it.percent} paused={st === 'paused'} />}
        <div className="sub-meta">
          {st === 'done' ? (a.gone(key) ? <span className="gone">File moved or deleted</span> : <span className="ok">Done</span>)
            : st === 'error' ? <span className="error-text sub-err" title={it.message}>{it.message || 'Failed'}</span>
            : <span>{left}</span>}
          {(st === 'running' || (st === 'paused' && it.percent > 0)) && <Percent value={it.percent} />}
        </div>
      </div>
      <div className="actions sub-actions">
        {(st === 'waiting' || (st === 'running' && !it.note)) && <IconBtn tip="Pause video" onClick={act('pause')}><IPause /></IconBtn>}
        {st === 'paused' && <IconBtn tip="Resume video" onClick={act('resume')}><IPlay /></IconBtn>}
        {(st === 'error' || st === 'cancelled') && <IconBtn tip="Retry video" onClick={act('retry')}><IRetry /></IconBtn>}
        {(st === 'waiting' || st === 'running' || st === 'paused') && <IconBtn tip="Cancel video" onClick={act('cancel')}><IStop /></IconBtn>}
        <IconBtn tip="Remove video" onClick={act('remove')}><IClose /></IconBtn>
      </div>
    </motion.li>
  )
}

// Waiting and paused cards can be moved. Running, finished and failed ones stay where they are.
export const isMovable = (c: Card) => c.enqueued && (c.state === 'waiting' || c.state === 'paused')

export function JobCard({ c, a, place }: { c: Card; a: CardActions; place?: number }) {
  const reduce = useReducedMotion()
  const controls = useDragControls()
  const el = useRef<HTMLLIElement>(null)
  const movable = isMovable(c)
  const [dragging, setDragging] = useState(false)
  const group = c.kind === 'playlist'
  const sum = group ? summarize(c.items) : null
  const percent = sum ? sum.percent : c.percent
  const showBar = (c.state === 'running' && (c.live !== 'live' || !!c.note)) || c.state === 'paused' || (group && c.state === 'waiting' && percent > 0)
  const title = c.title || (c.state === 'error' ? 'Could not download' : 'Getting video details')
  const err = c.state === 'error'
  // Finished video: thumbnail and title play it. Finished batch: the thumbnail opens the folder.
  const doneItem = group ? c.items.find((i) => i.status === 'done' && i.path) : undefined
  const playPath = c.state !== 'done' ? '' : group ? (doneItem ? dirOf(doneItem.path) : '') : c.path
  const canPlay = !!playPath && !a.gone(c.id)
  const run = () => a.play(c.id, playPath)
  return (
    <motion.li ref={el} layout="position" data-card={c.id} className={`card ${c.state}${group ? ' group' : ''}${movable ? ' movable' : ''}${dragging ? ' dragging' : ''}`}
      tabIndex={movable ? 0 : undefined} aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
      onKeyDown={movable ? (e) => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(e.target as HTMLElement).closest('input')) { e.preventDefault(); a.move(c.id, e.key === 'ArrowUp' ? -1 : 1) }
      } : undefined}
      drag={movable ? 'y' : false} dragListener={false} dragControls={controls} dragSnapToOrigin dragElastic={0} dragMomentum={false}
      onDragStart={() => { setDragging(true); a.dragStart(c.id) }} onDrag={() => el.current && a.dragMove(c.id, el.current)} onDragEnd={() => { setDragging(false); a.dragEnd() }}
      initial={{ opacity: 0, y: -14, filter: 'blur(6px)' }}
      animate={err ? { opacity: 1, y: 0, filter: 'blur(0px)', x: [0, -6, 6, -4, 4, 0] } : { opacity: 1, y: 0, filter: 'blur(0px)', x: 0 }}
      exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)' }} transition={{ ...spring, x: { duration: 0.4 } }}>
      {movable && <span className="grip" aria-hidden="true" onPointerDown={(e) => { e.preventDefault(); controls.start(e) }}><IGrip /></span>}
      <div className="card-main">
        <div className={`thumb${canPlay ? ' playable' : ''}`} {...playable(canPlay, group ? 'Open folder' : `Play ${title}`, run)}>{c.thumbnail ? <img src={c.thumbnail} alt="" draggable={false} /> : <div className="thumb-empty" />}</div>
        <div className="body">
          <div className="row">
            <div className={`title${canPlay && !group ? ' playable' : ''}`} title={title} {...playable(canPlay && !group, `Play ${title}`, run)}>{title}</div>
            <Actions c={c} a={a} sum={sum} />
          </div>
          <div className="row badges"><Badge domain={c.domain} site={c.site} />
            {c.live === 'live' && (c.state === 'running' || c.state === 'waiting') && <span className="live-badge"><i className="live-dot" />Live</span>}
            {group && <button className="text-btn expand" aria-expanded={c.expanded} aria-label={c.expanded ? 'Hide videos' : 'Show videos'} onClick={() => a.toggle(c.id)}>
              {c.expanded ? 'Hide videos' : 'Show videos'} <motion.span className="chev" animate={{ rotate: c.expanded ? 180 : 0 }} transition={{ duration: reduce ? 0 : 0.2 }}><IChevron /></motion.span></button>}
          </div>
          {showBar && <Bar value={percent} paused={c.state === 'paused'} />}
          <Status c={c} a={a} sum={sum} place={place} />
        </div>
      </div>
      {group && (
        <AnimatePresence initial={false}>
          {c.expanded && (
            <motion.ul className="subs" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.28, ease: [0.32, 0.72, 0, 1] }}>
              <AnimatePresence initial={false} mode="popLayout">
                {sortRows(c.items).map((it) => <SubRow key={it.index} c={c} it={it} a={a} />)}
              </AnimatePresence>
            </motion.ul>
          )}
        </AnimatePresence>
      )}
    </motion.li>
  )
}
