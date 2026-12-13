import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { DEFAULT_OPTIONS, validateCut } from '../main/args'
import { domainOf, linkFromDrop, shouldOfferLink } from '../main/link'
import type { ControlAction, ItemAction, FileOptions, PlaylistItem, ProbeResult, SettingsPatch, ToolInfo } from './types'
import { Card, JobCard } from './Cards'
import { History } from './History'
import { QUALITY_OPTIONS } from './Options'
import { SettingsPanel, Prefs } from './Settings'
import { PlaylistSheet } from './Sheet'
import { IGear, Nav, Seg } from './ui'

type Playlist = Extract<ProbeResult, { kind: 'playlist' }>
type Tab = 'downloads' | 'history'

const blank = (id: string, url: string): Card => ({
  id, url, kind: 'single', state: 'probing', title: '', thumbnail: '', site: '', domain: '', percent: 0, speed: '', eta: '', path: '', message: '',
  live: '', bytes: 0, elapsed: 0, fix: '', items: [], enqueued: false, expanded: false
})

const DEFAULT_PREFS: Prefs = { maxParallel: 3, speedLimit: 0, browser: 'off', catchLinks: false, autoUpdate: true }
const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)

export default function App() {
  const [url, setUrl] = useState('')
  const [options, setOptionsState] = useState<FileOptions>(DEFAULT_OPTIONS)
  const [folder, setFolder] = useState('')
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const [tool, setTool] = useState<ToolInfo | null>(null)
  const [tab, setTab] = useState<Tab>('downloads')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [drag, setDrag] = useState(0)
  const [chip, setChip] = useState<string | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [hint, setHint] = useState('')
  const [sheet, setSheet] = useState<{ data: Playlist; url: string } | null>(null)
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

  const patchCard = useCallback((id: string, patch: Partial<Card>) => setCards((l) => l.map((c) => (c.id === id ? { ...c, ...patch } : c))), [])

  useEffect(() => {
    window.api.getSettings().then((s) => {
      setOptionsState(s.options); setFolder(s.folder)
      setPrefs({ maxParallel: s.maxParallel, speedLimit: s.speedLimit, browser: s.browser, catchLinks: s.catchLinks, autoUpdate: s.autoUpdate })
    })
    window.api.getToolInfo().then(setTool)
    const off1 = window.api.onTool(setTool)
    const off2 = window.api.onProgress((e) => {
      setCards((list) => list.map((c) => {
        if (c.id !== e.id) return c
        if (e.type === 'job') return { ...c, ...e.patch }
        // A thumbnail from the download only fills a gap. The one from the list stays.
        const { thumbnail, ...rest } = e.patch
        return { ...c, items: c.items.map((it) => (it.index === e.index ? { ...it, ...rest, ...(thumbnail && !it.thumbnail ? { thumbnail } : {}) } : it)) }
      }))
    })
    return () => { off1(); off2() }
  }, [])

  const setOptions = (p: Partial<FileOptions>) => {
    const next = { ...optionsRef.current, ...p }
    setOptionsState(next)
    window.api.setOptions(next)
  }

  // Check the link, then either queue one video or open the playlist sheet.
  const begin = async (id: string, link: string) => {
    const r = await window.api.probe(id, link)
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

  // Starts one link: adds a card and checks the link.
  const startLink = (link: string) => {
    const cut = validateCut(optionsRef.current.from, optionsRef.current.to)
    if (!cut.ok) { setHint(cut.error); setSettingsOpen(true); return }
    setHint('')
    const id = crypto.randomUUID()
    setCards((l) => [blank(id, link), ...l])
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

  const confirmPlaylist = async (items: PlaylistItem[]) => {
    if (!sheet) return
    const { data, url: link } = sheet
    setSheet(null)
    const id = crypto.randomUUID()
    const card: Card = {
      ...blank(id, link), kind: 'playlist', state: 'waiting', title: data.title, thumbnail: data.thumbnail, site: data.site, domain: data.domain, expanded: true,
      items: items.map((i) => ({ index: i.index, id: i.id, title: i.title, duration: i.duration, thumbnail: i.thumbnail, status: 'waiting' as const, percent: 0, speed: '', eta: '', path: '', message: '' }))
    }
    setCards((l) => [card, ...l])
    setUrl('')
    const res = await window.api.enqueue({ id, url: link, options: optionsRef.current, playlist: { title: data.title, indexes: items.map((i) => i.index), ids: items.map((i) => i.id), urls: items.map((i) => i.url) } })
    if (res.ok) patchCard(id, { enqueued: true })
    else patchCard(id, { state: 'error', message: res.error })
  }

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
    remove: (id: string) => { window.api.control(id, 'remove'); setCards((l) => l.filter((c) => c.id !== id)) },
    toggle: (id: string) => setCards((l) => l.map((c) => (c.id === id ? { ...c, expanded: !c.expanded } : c))),
    wait: waitAndRecord
  }
  const finished = cards.filter((c) => c.state === 'done' || c.state === 'error' || c.state === 'cancelled')
  const clearFinished = () => { finished.forEach((c) => window.api.control(c.id, 'remove')); setCards((l) => l.filter((c) => !finished.includes(c))) }

  const paste = async () => { try { setUrl((await navigator.clipboard.readText()).trim()); input.current?.focus() } catch { /* denied */ } }
  const change = async () => { const f = await window.api.pickFolder(); if (f) setFolder(f) }
  const folderName = folder.split(/[\\/]/).filter(Boolean).pop() || folder

  const setPref = async (p: SettingsPatch) => {
    setPrefs((x) => ({ ...x, ...p } as Prefs))
    const n = await window.api.setSettings(p)
    setPrefs({ maxParallel: n.maxParallel, speedLimit: n.speedLimit, browser: n.browser, catchLinks: n.catchLinks, autoUpdate: n.autoUpdate })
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
            <input ref={input} value={url} onChange={(e) => { setUrl(e.target.value); setHint('') }} placeholder="Paste a video or playlist link"
              onKeyDown={(e) => e.key === 'Enter' && !(e.metaKey || e.ctrlKey) && start()} spellCheck={false} autoFocus aria-label="Video link" />
            <button className="paste" onClick={paste} aria-label="Paste from clipboard">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="3" width="8" height="4" rx="1" /><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2" /></svg>
            </button>
          </div>
          {hint && <div className="hint" role="status">{hint}</div>}
          <AnimatePresence initial={false}>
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

          <Seg id="q" label="Quality" value={options.quality} options={QUALITY_OPTIONS} onChange={(q) => setOptions({ quality: q })} />

          <div className="folder">Saves to <strong>{folderName}</strong> <button className="text-btn" onClick={change}>Change</button></div>

          <motion.button className="go" whileTap={{ scale: 0.97 }} transition={{ duration: 0.12 }} onClick={start}>Download</motion.button>

          {cards.length === 0 && <div className="empty">Downloads show up here</div>}
          {finished.length > 0 && <div className="list-head"><button className="text-btn" onClick={clearFinished}>Clear finished</button></div>}
          <ul className="list">
            <AnimatePresence initial={false}>
              {cards.map((c) => <JobCard key={c.id} c={c} a={actions} />)}
            </AnimatePresence>
          </ul>
        </main>
      ) : (
        <main key="history" className="history"><h1 className="sr">History</h1><History onAgain={(u) => { goDownloads(); startLink(u) }} /></main>
      )}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel key="settings" prefs={prefs} folder={folder} options={options} tool={tool} onPref={setPref} onOptions={setOptions}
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
