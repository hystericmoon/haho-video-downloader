import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { DEFAULT_OPTIONS, validateCut } from '../main/args'
import { domainOf, linkFromDrop, shouldOfferLink } from '../main/link'
import { isHttpUrl } from '../main/parse'
import { moveWithin, settleOrder } from '../main/queue'
import { formatBytes, placeLabel } from '../main/format'
import { diskDecision } from '../main/alerts'
import type { AppUpdateInfo, ControlAction, ItemAction, FileOptions, PlaylistItem, ProbeResult, SettingsPatch, ToolInfo } from './types'
import { Card, isMovable, JobCard } from './Cards'
import { History } from './History'
import { TypeQuality } from './Options'
import { Preview } from './Preview'
import type { PreviewState } from './Preview'
import { SettingsPanel, Prefs } from './Settings'
import { PlaylistSheet } from './Sheet'
import { IGear, Nav } from './ui'

type Playlist = Extract<ProbeResult, { kind: 'playlist' }>
type Tab = 'downloads' | 'history'

const blank = (id: string, url: string): Card => ({
  id, url, kind: 'single', state: 'probing', title: '', thumbnail: '', site: '', domain: '', percent: 0, speed: '', eta: '', path: '', message: '',
  live: '', bytes: 0, elapsed: 0, fix: '', items: [], enqueued: false, expanded: false
})

const DEFAULT_PREFS: Prefs = { maxParallel: 3, speedLimit: 0, browser: 'off', catchLinks: false, autoUpdate: true, appAutoUpdate: true, notify: true }
const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)

export default function App() {
  const reduce = useReducedMotion()
  const [url, setUrl] = useState('')
  const [options, setOptionsState] = useState<FileOptions>(DEFAULT_OPTIONS)
  const [folder, setFolder] = useState('')
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const [tool, setTool] = useState<ToolInfo | null>(null)
  const [tab, setTab] = useState<Tab>('downloads')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [drag, setDrag] = useState(0)
  const [chip, setChip] = useState<string | null>(null)
  const [appUp, setAppUp] = useState<AppUpdateInfo | null>(null)
  const [laterV, setLaterV] = useState('') // version whose chip was hidden until next launch
  const [askRestart, setAskRestart] = useState(false)
  const [cards, setCards] = useState<Card[]>([])
  const [hint, setHint] = useState('')
  const [sheet, setSheet] = useState<{ data: Playlist; url: string } | null>(null)
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [announce, setAnnounce] = useState('')
  const [warn, setWarn] = useState<{ text: string; force: () => void; retry: () => void } | null>(null)
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const previewRef = useRef<PreviewState | null>(null)
  previewRef.current = preview
  // The one probe of the link in the field. Download takes it over instead of probing again.
  const probeRef = useRef<{ link: string; pid: string; promise: Promise<ProbeResult> } | null>(null)
  const probeIds = useRef(new Map<string, string>()) // card id -> id of the probe it uses
  const refocus = useRef<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const cardsRef = useRef<Card[]>([])
  cardsRef.current = cards
  const optionsRef = useRef(options)
  optionsRef.current = options
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const urlRef = useRef(url)
  urlRef.current = url
  const dismissed = useRef(new Set<string>())

  // Check the link in the field 400 ms after typing stops. A new link cancels the running check.
  useEffect(() => {
    const link = url.trim()
    if (!isHttpUrl(link)) { cancelProbe(); setPreview(null); return }
    if (probeRef.current?.link === link) return
    cancelProbe(); setPreview(null)
    const t = setTimeout(() => {
      setPreview({ link, kind: 'loading' })
      probeLink(link).promise.then((r) => {
        if (probeRef.current?.link !== link) return
        if (r.kind === 'error') { probeRef.current = null; setPreview(r.message ? { link, kind: 'error', message: r.message, fix: r.fix } : null) }
        else setPreview({ link, kind: 'ready', data: r })
      })
    }, 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  const patchCard = useCallback((id: string, patch: Partial<Card>) => setCards((l) => l.map((c) => (c.id === id ? { ...c, ...patch } : c))), [])

  useEffect(() => {
    window.api.getSettings().then((s) => {
      setOptionsState(s.options); setFolder(s.folder)
      setPrefs({ maxParallel: s.maxParallel, speedLimit: s.speedLimit, browser: s.browser, catchLinks: s.catchLinks, autoUpdate: s.autoUpdate, appAutoUpdate: s.appAutoUpdate, notify: s.notify })
    })
    window.api.getToolInfo().then(setTool)
    const off1 = window.api.onTool(setTool)
    window.api.getAppUpdate().then(setAppUp)
    const offU = window.api.onAppUpdate((i) => { setAppUp(i); if (i.phase !== 'ready') setAskRestart(false) })
    const off2 = window.api.onProgress((e) => {
      setCards((list) => list.map((c) => {
        if (c.id !== e.id) return c
        if (e.type === 'job') return { ...c, ...e.patch }
        // A thumbnail from the download only fills a gap. The one from the list stays.
        const { thumbnail, ...rest } = e.patch
        return { ...c, items: c.items.map((it) => (it.index === e.index ? { ...it, ...rest, ...(thumbnail && !it.thumbnail ? { thumbnail } : {}) } : it)) }
      }))
    })
    // A system notification was clicked: show that card.
    const off3 = window.api.onFocusCard((id) => {
      setTab('downloads'); setSettingsOpen(false)
      setTimeout(() => (document.querySelector(`[data-card="${id}"]`) as HTMLElement | null)?.scrollIntoView({ behavior: 'auto', block: 'center' }), 120)
    })
    return () => { off1(); off2(); off3(); offU() }
  }, [])

  const setOptions = (p: Partial<FileOptions>) => {
    const next = { ...optionsRef.current, ...p }
    setOptionsState(next)
    window.api.setOptions(next)
  }

  // Check the link, then either queue one video or open the playlist sheet.
  const probeLink = (link: string) => {
    if (probeRef.current?.link === link) return probeRef.current
    cancelProbe()
    const pid = crypto.randomUUID()
    const p = { link, pid, promise: window.api.probe(pid, link) }
    probeRef.current = p
    return p
  }
  const cancelProbe = () => { const p = probeRef.current; probeRef.current = null; if (p) window.api.control(p.pid, 'cancel') }
  // The card takes the probe of the preview (running or finished), or starts its own.
  const takeProbe = (id: string, link: string) => {
    const p = probeLink(link)
    probeRef.current = null
    probeIds.current.set(id, p.pid)
    return p.promise
  }

  const begin = async (id: string, link: string) => {
    const r = await takeProbe(id, link)
    if (!cardsRef.current.some((c) => c.id === id)) return
    if (r.kind === 'error') { if (r.message) patchCard(id, { state: 'error', message: r.message, fix: r.fix ?? '' }); return }
    if (r.kind === 'playlist') {
      setCards((l) => l.filter((c) => c.id !== id))
      setSheet({ data: r, url: link })
      return
    }
    const meta = { title: r.title, thumbnail: r.thumbnail, site: r.site, domain: r.domain }
    patchCard(id, meta)
    if (r.live === 'upcoming') { patchCard(id, { state: 'upcoming', live: 'upcoming' }); return }
    const live = r.live === 'live'
    if (live) patchCard(id, { live: 'live' })
    const res = await window.api.enqueue({ id, url: link, options: optionsRef.current, live, meta })
    if (res.ok) patchCard(id, { enqueued: true })
    else patchCard(id, { state: 'error', message: res.error })
  }

  // Estimated size of the video in the field, when the preview already knows it.
  const sizeFor = (link: string): number | null => {
    const k = previewRef.current
    return k?.link === link && k.kind === 'ready' && k.data.kind === 'video' ? k.data.sizes[optionsRef.current.quality === 'tv' ? '1080' : optionsRef.current.quality] ?? null : null
  }
  // Warns (and returns true) when the save folder's disk is too full. The user decides: Download anyway, or Change folder.
  const lowDisk = async (needed: number | null, force: () => void, retry: () => void): Promise<boolean> => {
    const d = diskDecision(await window.api.diskFree(), needed)
    if (d.warn) setWarn({ text: d.message, force, retry })
    return d.warn
  }

  // Starts one link: adds a card and checks the link.
  const startLink = async (link: string, force = false) => {
    const cut = validateCut(optionsRef.current.from, optionsRef.current.to)
    if (!cut.ok) { setHint(cut.error); setSettingsOpen(true); return }
    setHint(''); setWarn(null)
    const known = previewRef.current
    if (known?.link === link && known.kind === 'ready' && known.data.kind === 'playlist' && probeRef.current?.link === link) {
      probeRef.current = null
      setSheet({ data: known.data, url: link }); setUrl('')
      return
    }
    if (!force && await lowDisk(sizeFor(link), () => { setWarn(null); startLink(link, true) }, () => { setWarn(null); startLink(link) })) return
    const id = crypto.randomUUID()
    // After the disk check we are outside a click handler, so the list ref is updated by hand for begin().
    cardsRef.current = [...cardsRef.current, blank(id, link)]
    setCards((l) => [...l, blank(id, link)])
    setUrl('')
    begin(id, link)
  }
  const start = () => {
    const link = urlRef.current.trim()
    if (!/^https?:\/\//i.test(link)) { setHint('Paste a link that starts with http or https.'); return }
    startLink(link)
  }
  const startRef = useRef(start)
  startRef.current = start
  const startLinkRef = useRef(startLink)
  startLinkRef.current = startLink
  const goDownloads = () => { setTab('downloads'); setSettingsOpen(false) }

  // Upcoming stream: queue it and let yt-dlp wait for it to start.
  const waitAndRecord = async (id: string) => {
    const c = cardsRef.current.find((x) => x.id === id)
    if (!c) return
    patchCard(id, { state: 'probing', live: 'live' })
    const res = await window.api.enqueue({ id, url: c.url, options: optionsRef.current, live: true, wait: true, meta: { title: c.title, thumbnail: c.thumbnail, site: c.site, domain: c.domain } })
    if (res.ok) patchCard(id, { enqueued: true })
    else patchCard(id, { state: 'error', message: res.error })
  }

  const launchPlaylist = async (data: Playlist, link: string, items: PlaylistItem[]) => {
    const id = crypto.randomUUID()
    const card: Card = {
      ...blank(id, link), kind: 'playlist', state: 'waiting', title: data.title, thumbnail: data.thumbnail, site: data.site, domain: data.domain, expanded: true,
      items: items.map((i) => ({ index: i.index, id: i.id, title: i.title, duration: i.duration, thumbnail: i.thumbnail, status: 'waiting' as const, percent: 0, speed: '', eta: '', path: '', message: '' }))
    }
    setCards((l) => [...l, card])
    setUrl('')
    const res = await window.api.enqueue({ id, url: link, options: optionsRef.current, playlist: { title: data.title, indexes: items.map((i) => i.index), ids: items.map((i) => i.id), urls: items.map((i) => i.url) } })
    if (res.ok) patchCard(id, { enqueued: true })
    else patchCard(id, { state: 'error', message: res.error })
  }
  const confirmPlaylist = (items: PlaylistItem[]) => {
    if (!sheet) return
    const { data, url: link } = sheet
    setSheet(null); setWarn(null)
    checkAndLaunch(data, link, items)
  }
  const checkAndLaunch = async (data: Playlist, link: string, items: PlaylistItem[]) => {
    if (await lowDisk(null, () => { setWarn(null); launchPlaylist(data, link, items) }, () => { setWarn(null); checkAndLaunch(data, link, items) })) return
    launchPlaylist(data, link, items)
  }

  // ---- reorder: drag with the handle, or Alt+Up / Alt+Down on a focused card ----
  const dragFrom = useRef<string[]>([])
  const dragId = useRef('')
  const canMove = (id: string) => { const c = cardsRef.current.find((x) => x.id === id); return !!c && isMovable(c) }
  const putOrder = (ids: string[]) => setCards((l) => ids.map((id) => l.find((c) => c.id === id)!).filter(Boolean))
  const saveOrder = (ids: string[]) => { window.api.reorder(ids) }
  // Waiting downloads start from the top down: the first waiting card is next.
  const waitingIds = (ids: string[]) => ids.filter((id) => { const c = cardsRef.current.find((x) => x.id === id); return !!c && c.enqueued && c.state === 'waiting' })
  const place = (ids: string[], id: string, dir: 'up' | 'down') => {
    const r = waitingIds(ids).indexOf(id) + 1
    return `Moved ${dir}.${r ? ` ${r === 1 ? 'Starts next' : placeLabel(r)}.` : ''}`
  }
  const moveCard = (id: string, delta: number) => {
    const ids = cardsRef.current.map((c) => c.id)
    const next = moveWithin(ids, id, delta, canMove)
    if (!next) { setAnnounce(delta < 0 ? 'Already first in line.' : 'Already last in line.'); return }
    refocus.current = id
    putOrder(next); saveOrder(next); setAnnounce(place(next, id, delta < 0 ? 'up' : 'down'))
  }
  // While dragging, the card swaps with a neighbour as soon as its middle passes the neighbour's middle.
  const dragCheck = (id: string, el: HTMLElement) => {
    const ids = cardsRef.current.map((c) => c.id), i = ids.indexOf(id)
    const mid = (r: DOMRect) => (r.top + r.bottom) / 2
    const me = mid(el.getBoundingClientRect())
    const neighbour = (k: number) => document.querySelector(`[data-card="${ids[k]}"]`)?.getBoundingClientRect()
    const up = i > 0 ? neighbour(i - 1) : undefined, down = i < ids.length - 1 ? neighbour(i + 1) : undefined
    let j = -1
    if (up && me < mid(up)) j = i - 1
    else if (down && me > mid(down)) j = i + 1
    if (j < 0) return
    const next = [...ids]; next.splice(i, 1); next.splice(j, 0, id)
    putOrder(next)
  }
  const dragDone = () => {
    const now = cardsRef.current.map((c) => c.id)
    const orig = dragFrom.current
    if (!orig.length) return
    dragFrom.current = []
    // Cards that cannot move go back to their own places.
    const fixed = settleOrder(now, orig, canMove)
    putOrder(fixed)
    if (fixed.join() === orig.join()) return
    saveOrder(fixed)
    const moved = dragId.current
    if (moved) setAnnounce(place(fixed, moved, fixed.indexOf(moved) < orig.indexOf(moved) ? 'up' : 'down'))
  }
  // After a keyboard move the card keeps the focus.
  useLayoutEffect(() => {
    const id = refocus.current
    if (!id) return
    refocus.current = null
    ;(document.querySelector(`[data-card="${id}"]`) as HTMLElement | null)?.focus()
  }, [cards])

  const actions = {
    control: (id: string, a: ControlAction) => {
      const c = cardsRef.current.find((x) => x.id === id)
      if (a === 'retry' && c && !c.enqueued) { patchCard(id, { state: 'probing', message: '' }); begin(id, c.url); return }
      window.api.control(id, a)
    },
    controlItem: (id: string, index: number, a: ItemAction) => {
      window.api.controlItem(id, index, a)
      if (a === 'remove') setCards((l) => l.flatMap((c) => {
        if (c.id !== id) return [c]
        const items = c.items.filter((i) => i.index !== index)
        return items.length ? [{ ...c, items }] : []
      }))
    },
    move: (id: string, delta: number) => moveCard(id, delta),
    dragStart: (id: string) => { dragFrom.current = cardsRef.current.map((c) => c.id); dragId.current = id },
    dragMove: (id: string, el: HTMLElement) => dragCheck(id, el),
    dragEnd: () => dragDone(),
    remove: (id: string) => {
      const pid = probeIds.current.get(id)
      if (pid) { window.api.control(pid, 'cancel'); probeIds.current.delete(id) }
      window.api.control(id, 'remove'); setCards((l) => l.filter((c) => c.id !== id)) },
    toggle: (id: string) => setCards((l) => l.map((c) => (c.id === id ? { ...c, expanded: !c.expanded } : c))),
    wait: waitAndRecord,
    play: async (key: string, path: string) => { if ((await window.api.openPath(path)) === 'missing') setGone((s) => new Set(s).add(key)) },
    gone: (key: string) => gone.has(key)
  }
  const line = cards.filter((c) => c.enqueued && c.state === 'waiting').map((c) => c.id)
  // A new card is added at the bottom: scroll it into view.
  const count = useRef(0)
  useEffect(() => {
    if (cards.length > count.current && count.current >= 0 && cards.length > 0 && !dragFrom.current.length) {
      const id = cards[cards.length - 1].id
      requestAnimationFrame(() => (document.querySelector(`[data-card="${id}"]`) as HTMLElement | null)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' }))
    }
    count.current = cards.length
  }, [cards.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const finished = cards.filter((c) => c.state === 'done' || c.state === 'error' || c.state === 'cancelled')
  const clearFinished = () => { finished.forEach((c) => window.api.control(c.id, 'remove')); setCards((l) => l.filter((c) => !finished.includes(c))) }

  const paste = async () => { try { setUrl((await navigator.clipboard.readText()).trim()); input.current?.focus() } catch { /* denied */ } }
  const change = async (): Promise<boolean> => { const f = await window.api.pickFolder(); if (f) setFolder(f); return !!f }
  const folderName = folder.split(/[\\/]/).filter(Boolean).pop() || folder

  const setPref = async (p: SettingsPatch) => {
    setPrefs((x) => ({ ...x, ...p } as Prefs))
    const n = await window.api.setSettings(p)
    setPrefs({ maxParallel: n.maxParallel, speedLimit: n.speedLimit, browser: n.browser, catchLinks: n.catchLinks, autoUpdate: n.autoUpdate, appAutoUpdate: n.appAutoUpdate, notify: n.notify })
    if ('catchLinks' in p && !p.catchLinks) setChip(null)
  }
  const checkUpdate = async () => { setTool(await window.api.checkUpdate()) }

  // Window focus: offer a copied link. The clipboard is read only here, only when the setting is on.
  useEffect(() => {
    const onFocus = async () => {
      if (!prefsRef.current.catchLinks) return
      const text = await window.api.readClipboard()
      setChip(shouldOfferLink({ enabled: prefsRef.current.catchLinks, clipboard: text, inList: cardsRef.current.map((c) => c.url), dismissed: dismissed.current, field: urlRef.current }))
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // Keyboard: Cmd+Enter downloads, Cmd+comma opens Settings, Escape closes it.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey
      if (meta && e.key === 'Enter') { e.preventDefault(); if (!sheetRef.current) { setTab('downloads'); setSettingsOpen(false); startRef.current() } }
      else if (meta && e.key === ',') { e.preventDefault(); setSettingsOpen((o) => !o) }
      else if (e.key === 'Escape' && !sheetRef.current) setSettingsOpen(false)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const sheetRef = useRef(sheet)
  sheetRef.current = sheet

  // Cmd+V while no field has focus: paste the link into the link field.
  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      if (isField(e.target) || sheetRef.current) return
      const t = e.clipboardData?.getData('text')?.trim()
      if (!t) return
      e.preventDefault()
      setTab('downloads'); setSettingsOpen(false); setUrl(t)
      setTimeout(() => input.current?.focus(), 0)
    }
    document.addEventListener('paste', h)
    return () => document.removeEventListener('paste', h)
  }, [])

  // Drag and drop: a link, text with a link, or a .webloc / .url file.
  useEffect(() => {
    const has = (e: DragEvent) => { const t = e.dataTransfer?.types; return !!t && (t.includes('text/uri-list') || t.includes('text/plain') || t.includes('Files')) }
    const enter = (e: DragEvent) => { if (has(e)) { e.preventDefault(); setDrag((n) => n + 1) } }
    const over = (e: DragEvent) => { e.preventDefault() }
    const leave = (e: DragEvent) => { if (has(e)) setDrag((n) => Math.max(0, n - 1)) }
    const drop = async (e: DragEvent) => {
      e.preventDefault(); setDrag(0)
      const dt = e.dataTransfer
      if (!dt) return
      const uriList = dt.getData('text/uri-list'), text = dt.getData('text/plain'), f = dt.files?.[0]
      const fileText = f && f.size < 200_000 ? await f.text().catch(() => undefined) : undefined
      const link = linkFromDrop({ uriList, text, fileName: f?.name, fileText })
      if (!link) { goDownloads(); setHint('That is not a web link.'); return }
      goDownloads(); setUrl(link)
      startLinkRef.current(link)
    }
    const end = () => setDrag(0)
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', over); window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop); window.addEventListener('dragend', end)
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop); window.removeEventListener('dragend', end)
    }
  }, [])

  const restartNow = async () => { const r = await window.api.installAppUpdate(); if (r === 'busy') setAskRestart(true) }
  const restartWhenDone = () => { setAskRestart(false); void window.api.restartWhenIdle(true) }
  const cancelRestart = () => { setAskRestart(false); void window.api.restartWhenIdle(false) }
  const updateChip = appUp?.phase === 'ready' && laterV !== appUp.latest
  const takeChip = () => { if (!chip) return; dismissed.current.add(chip); const l = chip; setChip(null); startLink(l) }
  const dismissChip = () => { if (chip) dismissed.current.add(chip); setChip(null) }

  return (
    <div className="app">
      <div className="glows"><div className="glow g1" /><div className="glow g2" /></div>
      <div className="topbar">
        <Nav id="tab" label="Sections" value={tab} options={[{ id: 'downloads', label: 'Downloads' }, { id: 'history', label: 'History' }]}
          onChange={(t) => { setTab(t); setSettingsOpen(false) }} />
        <button className={`gear glass-ico${settingsOpen ? ' on' : ''}`} aria-label="Settings" aria-pressed={settingsOpen} onClick={() => setSettingsOpen((o) => !o)}><IGear /></button>
      </div>
      {tab === 'downloads' ? (
        <main key="downloads">
          <h1 className="sr">Haho Video Downloader</h1>
          <div className="glass pill field">
            <input ref={input} value={url} onChange={(e) => { setUrl(e.target.value); setHint(''); setWarn(null) }} placeholder="Paste a video or playlist link"
              onKeyDown={(e) => e.key === 'Enter' && !(e.metaKey || e.ctrlKey) && start()} spellCheck={false} autoFocus aria-label="Video link" />
            <button className="paste" onClick={paste} aria-label="Paste from clipboard">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="3" width="8" height="4" rx="1" /><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2" /></svg>
            </button>
          </div>
          {hint && <div className="hint" role="status">{hint}</div>}
          {warn && (
            <div className="hint disk" role="alert">
              <span>{warn.text}</span>
              <span className="hint-acts">
                <button className="pill-btn" onClick={warn.force}>Download anyway</button>
                <button className="pill-btn" onClick={async () => { if (await change()) warn.retry() }}>Change folder</button>
              </span>
            </div>
          )}
          <AnimatePresence initial={false}>
            {updateChip && appUp && (
              <motion.div key="update-chip" className="chip glass" role="status" aria-label="App update" initial={{ opacity: 0, y: -8, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, y: -6, height: 0 }}
                transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}>
                <div className="chip-in">
                  {appUp.waiting ? (
                    <>
                      <div className="chip-text"><span className="chip-q">Restarting when downloads finish</span></div>
                      <button className="pill-btn" onClick={cancelRestart}>Cancel</button>
                    </>
                  ) : askRestart ? (
                    <>
                      <div className="chip-text"><span className="chip-q">Downloads are running. Restart when they finish?</span></div>
                      <button className="pill-btn solid" onClick={restartWhenDone}>Restart when done</button>
                      <button className="pill-btn" onClick={() => setAskRestart(false)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <div className="chip-text"><span className="chip-q">Version {appUp.latest} is ready</span></div>
                      <button className="pill-btn solid" onClick={restartNow}>Restart now</button>
                      <button className="pill-btn" onClick={() => setLaterV(appUp.latest)}>Later</button>
                    </>
                  )}
                </div>
              </motion.div>
            )}
            {chip && (
              <motion.div key="chip" className="chip glass" role="status" initial={{ opacity: 0, y: -8, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, y: -6, height: 0 }}
                transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}>
                <div className="chip-in">
                  <div className="chip-text"><span className="chip-q">Download copied link?</span><span className="chip-d">{domainOf(chip)}</span></div>
                  <button className="pill-btn solid" onClick={takeChip}>Download</button>
                  <button className="pill-btn" onClick={dismissChip}>Dismiss</button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {preview && (
              <motion.div key="preview" className="preview-wrap" style={{ overflow: 'hidden' }} initial={reduce ? false : { opacity: 0, height: 0, marginTop: -14 }}
                animate={{ opacity: 1, height: 'auto', marginTop: 0 }} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, marginTop: -14 }}
                transition={{ duration: reduce ? 0 : 0.24, ease: [0.32, 0.72, 0, 1] }}>
                <Preview state={preview} audio={options.quality === 'audio'} />
              </motion.div>
            )}
          </AnimatePresence>

          <TypeQuality options={options} set={setOptions} sizes={preview?.kind === 'ready' && preview.data.kind === 'video' ? preview.data.sizes : null}
            maxHeight={preview?.kind === 'ready' && preview.data.kind === 'video' ? preview.data.maxHeight : null} />

          <div className="folder">Saves to <strong>{folderName}</strong> <button className="text-btn" onClick={change}>Change</button></div>

          <motion.button className="go" whileTap={{ scale: 0.97 }} transition={{ duration: 0.12 }} onClick={start}>Download</motion.button>

          {cards.length === 0 && <div className="empty">Downloads show up here</div>}
          {finished.length > 0 && <div className="list-head"><button className="text-btn" onClick={clearFinished}>Clear finished</button></div>}
          <div className="sr" role="status" aria-live="polite">{announce}</div>
          <ul className="list">
            <AnimatePresence initial={false}>
              {cards.map((c) => <JobCard key={c.id} c={c} a={actions} place={line.indexOf(c.id) + 1 || undefined} />)}
            </AnimatePresence>
          </ul>
        </main>
      ) : (
        <main key="history" className="history"><h1 className="sr">History</h1><History onAgain={(u) => { goDownloads(); startLink(u) }} /></main>
      )}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel key="settings" appUp={appUp} onAppCheck={() => { void window.api.checkAppUpdate() }} onAppDownload={() => { void window.api.downloadAppUpdate() }} onAppRestart={restartNow} prefs={prefs} folder={folder} options={options} tool={tool} onPref={setPref} onOptions={setOptions}
            onFolder={change} onCheck={checkUpdate} onBack={() => setSettingsOpen(false)} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {drag > 0 && (
          <motion.div key="drop" className="drop-hl" aria-hidden="true" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <span>Drop a link to download</span>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {sheet && <PlaylistSheet key="sheet" data={sheet.data} onCancel={() => setSheet(null)} onConfirm={confirmPlaylist} />}
      </AnimatePresence>
    </div>
  )
}
