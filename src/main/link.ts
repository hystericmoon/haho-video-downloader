// Pure helpers for links: clipboard, drag and drop, .webloc and .url files.
import { isHttpUrl } from './parse.ts'

// The clipboard counts only when the whole text is one web link.
export function findLink(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const t = text.trim()
  if (!t || t.length > 2000 || /\s/.test(t) || !isHttpUrl(t)) return null
  return t
}

export function domainOf(url: string): string {
  try { return new URL(url.trim()).hostname.replace(/^www\./, '') } catch { return '' }
}

// A .webloc file is a small XML file: <key>URL</key><string>https://...</string>
export function parseWebloc(text: string): string | null {
  const m = /<key>URL<\/key>\s*<string>([^<]+)<\/string>/i.exec(text)
  return m ? findLink(m[1].replace(/&amp;/g, '&')) : null
}

// A .url file is an INI file with a line URL=https://...
export function parseUrlFile(text: string): string | null {
  const m = /^\s*URL\s*=\s*(\S+)\s*$/im.exec(text)
  return m ? findLink(m[1]) : null
}

// Picks the link out of what was dropped on the window.
export function linkFromDrop(d: { uriList?: string; text?: string; fileName?: string; fileText?: string }): string | null {
  if (d.fileText !== undefined) {
    const f = (d.fileName ?? '').toLowerCase()
    const l = f.endsWith('.webloc') ? parseWebloc(d.fileText) : f.endsWith('.url') ? parseUrlFile(d.fileText) : parseWebloc(d.fileText) ?? parseUrlFile(d.fileText)
    if (l) return l
  }
  for (const line of (d.uriList ?? '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const l = findLink(line)
    if (l) return l
  }
  return findLink(d.text)
}

// Decides if the chip "Download copied link?" should show.
export function shouldOfferLink(o: { enabled: boolean; clipboard: unknown; inList: string[]; dismissed: Iterable<string>; field: string }): string | null {
  if (!o.enabled) return null
  const l = findLink(o.clipboard)
  if (!l) return null
  if (o.inList.includes(l) || o.field.trim() === l) return null
  for (const d of o.dismissed) if (d === l) return null
  return l
}
