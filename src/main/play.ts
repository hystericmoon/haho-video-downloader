// Only files and folders the app downloaded may be opened. No Electron imports.
import { posix, win32 } from 'node:path'

export function isKnownPath(p: unknown, known: Iterable<string>, platform: string = process.platform): boolean {
  if (typeof p !== 'string' || !p || p.includes('\0')) return false
  const win = platform === 'win32', m = win ? win32 : posix
  if (!m.isAbsolute(p)) return false
  const clean = (x: string) => {
    let n = m.normalize(x)
    while (n.length > 1 && (n.endsWith('/') || n.endsWith('\\'))) n = n.slice(0, -1)
    return win ? n.toLowerCase() : n
  }
  const want = clean(p)
  for (const k of known) if (k && m.isAbsolute(k) && clean(k) === want) return true
  return false
}
