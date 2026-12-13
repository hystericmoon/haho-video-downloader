import { motion } from 'motion/react'
import type { ReactNode } from 'react'

export interface SegOption<T extends string> { id: T; label: string; note?: string; dim?: boolean; hint?: string } // note: small dim text after the label

// Segmented control with a sliding selected pill.
export function Seg<T extends string>({ id, label, value, options, onChange, small, className }: {
  id: string; label: string; value: T; options: SegOption<T>[]; onChange: (v: T) => void; small?: boolean; className?: string
}) {
  return (
    <div className={`glass pill seg${small ? ' sm' : ''}${className ? ` ${className}` : ''}`} role="radiogroup" aria-label={label} style={{ ['--n' as any]: options.length }}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} className={`${value === o.id ? 'on' : ''}${o.dim ? ' dim' : ''}`} title={o.hint} aria-description={o.hint} onClick={() => onChange(o.id)}>
          {value === o.id && <motion.span layoutId={`${id}-ind`} className="ind" transition={{ type: 'spring', stiffness: 380, damping: 26 }} />}
          <span className="lbl">{o.label}{o.note && <span className="sz"> · {o.note}</span>}</span>
        </button>
      ))}
    </div>
  )
}

// Tab control for the top bar: same look as Seg, but a tablist so it never mixes with the option groups.
export function Nav<T extends string>({ id, label, value, options, onChange }: {
  id: string; label: string; value: T; options: SegOption<T>[]; onChange: (v: T) => void
}) {
  return (
    <div className="glass pill nav" role="tablist" aria-label={label} style={{ ['--n' as any]: options.length }}>
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>
          {value === o.id && <motion.span layoutId={`${id}-ind`} className="nav-ind" transition={{ type: 'spring', stiffness: 380, damping: 26 }} />}
          <span className="lbl">{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="glass pill stepper" role="group" aria-label={label}>
      <button aria-label="Fewer" disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <span className="stepper-v" aria-live="polite">{value}</span>
      <button aria-label="More" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  )
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="switch-row" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span>{label}</span>
      <span className={`switch${checked ? ' on' : ''}`}>
        <motion.span className="knob" animate={{ x: checked ? 16 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 32 }} />
      </span>
    </button>
  )
}

export function hueOf(s: string): number {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360
  return h
}

// Small favicon-like badge: a colored dot with the first letter, then the site name.
export function Badge({ domain, site }: { domain: string; site: string }) {
  const name = domain || site
  if (!name) return null
  return (
    <span className="badge" title={name}>
      <span className="dot" style={{ background: `hsl(${hueOf(name)} 55% 52%)` }}>{name[0].toUpperCase()}</span>
      <span className="bname">{name}</span>
    </span>
  )
}

// Props that make a thumbnail or title clickable like a button: pointer, Tab focus, Enter and Space.
export function playable(on: boolean, label: string, run: () => void) {
  if (!on) return {}
  return {
    role: 'button' as const, tabIndex: 0, 'aria-label': label, onClick: run,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run() } }
  }
}

export function IconBtn({ tip, onClick, children }: { tip: string; onClick: () => void; children: ReactNode }) {
  return <button className="icon-btn glass-ico" data-tip={tip} aria-label={tip} onClick={onClick}>{children}</button>
}

const S = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
export const IPause = () => <svg {...S}><path d="M8 5v14M16 5v14" /></svg>
export const IPlay = () => <svg {...S}><path d="M7 4.5v15l12-7.5z" fill="currentColor" /></svg>
export const IRetry = () => <svg {...S}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
export const IClose = () => <svg {...S}><path d="M6 6l12 12M18 6L6 18" /></svg>
export const IStop = () => <svg {...S}><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" /></svg>
export const IGrip = () => <svg width={10} height={16} viewBox="0 0 10 16" fill="currentColor"><circle cx="2.5" cy="3" r="1.3" /><circle cx="7.5" cy="3" r="1.3" /><circle cx="2.5" cy="8" r="1.3" /><circle cx="7.5" cy="8" r="1.3" /><circle cx="2.5" cy="13" r="1.3" /><circle cx="7.5" cy="13" r="1.3" /></svg>
export const IChevron = () => <svg {...S}><path d="M6 9l6 6 6-6" /></svg>
export const IGear = () => <svg {...S} width={16} height={16}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
export const IBack = () => <svg {...S}><path d="M15 6l-6 6 6 6" /></svg>
export const IFolder = () => <svg {...S}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
export const ICopy = () => <svg {...S}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>
export const IDownload = () => <svg {...S}><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
export const ISearch = () => <svg {...S}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
