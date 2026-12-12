// Platform text and lists. No imports, so the renderer and plain node can both use it.
export type Platform = 'darwin' | 'win32' | 'linux' | (string & {})
export const isWin = (p: Platform) => p === 'win32'

// The Browser sign-in list. Safari does not exist on Windows.
export function browserOptions<T extends { id: string }>(list: T[], platform: Platform = process.platform): T[] {
  return isWin(platform) ? list.filter((b) => b.id !== 'safari') : list
}
// A saved Safari choice on Windows counts as off.
export function effectiveBrowser<B extends string>(b: B, platform: Platform = process.platform): B | 'off' {
  return isWin(platform) && b === 'safari' ? 'off' : b
}

export const WIN_BROWSER_HINT = 'Firefox works best on Windows. Chrome, Edge and Brave may block sign-in.'
export const revealLabel = (platform: Platform = process.platform) => (isWin(platform) ? 'Show in File Explorer' : 'Show in Finder')
export const modKey = (platform: Platform = process.platform) => (isWin(platform) ? 'Ctrl' : 'Cmd')
