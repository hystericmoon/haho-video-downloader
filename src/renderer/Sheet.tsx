import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { formatDuration } from '../main/playlist'
import type { PlaylistItem, ProbeResult } from './types'
import { Badge } from './ui'

type Playlist = Extract<ProbeResult, { kind: 'playlist' }>

export function PlaylistSheet({ data, onCancel, onConfirm }: { data: Playlist; onCancel: () => void; onConfirm: (items: PlaylistItem[]) => void }) {
  const [sel, setSel] = useState<Set<number>>(() => new Set(data.items.map((i) => i.index)))
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onCancel])
  const toggle = (n: number) => setSel((s) => { const c = new Set(s); c.has(n) ? c.delete(n) : c.add(n); return c })
  const n = sel.size
  const total = data.items.length
  return (
    <>
      <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onCancel} />
      <motion.section className="sheet" role="dialog" aria-modal="true" aria-label="Choose videos"
        initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 36 }}>
        <header className="sheet-head">
          <div className="sheet-title" title={data.title}>{data.title}</div>
          <div className="meta sheet-sub"><Badge domain={data.domain} site={data.site} /><span>{total} {total === 1 ? 'video' : 'videos'}{data.capped ? ' (first ' + total + ')' : ''}</span></div>
          <div className="sheet-tools">
            <button className="text-btn" onClick={() => setSel(new Set(data.items.map((i) => i.index)))}>Select all</button>
            <button className="text-btn" onClick={() => setSel(new Set())}>Select none</button>
          </div>
        </header>
        <ul className="sheet-list">
          {data.items.map((it) => (
            <li key={it.index}>
              <label className={`prow${sel.has(it.index) ? ' on' : ''}`}>
                <input type="checkbox" className="cb" checked={sel.has(it.index)} onChange={() => toggle(it.index)} aria-label={it.title} />
                <span className="pthumb">{it.thumbnail && <img src={it.thumbnail} alt="" draggable={false} loading="lazy" />}</span>
                <span className="ptitle" title={it.title}>{it.title}</span>
                <span className="pdur">{formatDuration(it.duration)}</span>
              </label>
            </li>
          ))}
        </ul>
        <footer className="sheet-foot">
          <button className="ghost" onClick={onCancel}>Cancel</button>
          <button className="go sheet-go" disabled={n === 0} onClick={() => onConfirm(data.items.filter((i) => sel.has(i.index)))}>
            {n === 0 ? 'Pick videos' : `Download ${n} ${n === 1 ? 'video' : 'videos'}`}
          </button>
        </footer>
      </motion.section>
    </>
  )
}
