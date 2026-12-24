// Downloads the Windows tools (yt-dlp.exe, ffmpeg.exe, ffprobe.exe) into vendor/win/ and checks every download against the
// publisher's checksum file. Nothing downloaded here is ever run. Fails loudly on any mismatch.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'vendor', 'win')
const stamp = join(out, '.verified.json')
const WANT = ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']
const sha = (b) => createHash('sha256').update(b).digest('hex')
const fail = (m) => { console.error('fetch-win-tools FAILED: ' + m); process.exit(1) }

// Already present and unchanged since it was verified? Then do nothing.
function valid() {
  if (!WANT.every((f) => existsSync(join(out, f))) || !existsSync(stamp)) return false
  try {
    const s = JSON.parse(readFileSync(stamp, 'utf8'))
    return WANT.every((f) => s.files?.[f] === sha(readFileSync(join(out, f))))
  } catch { return false }
}
if (!process.argv.includes('--force') && valid()) { console.log('Windows tools already present and verified, skipping.'); process.exit(0) }

const H = { 'User-Agent': 'video-downloader-build', Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) }
async function json(url) { const r = await fetch(url, { headers: H }); if (!r.ok) fail(`${url} -> HTTP ${r.status}`); return r.json() }
async function bytes(url) { const r = await fetch(url, { headers: { 'User-Agent': H['User-Agent'] }, redirect: 'follow' }); if (!r.ok) fail(`${url} -> HTTP ${r.status}`); return new Uint8Array(await r.arrayBuffer()) }
function sums(text) {
  const m = new Map()
  for (const l of text.split(/\r?\n/)) { const x = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(l); if (x) m.set(x[2].replace(/^\.?\//, ''), x[1].toLowerCase()) }
  return m
}
function asset(rel, name) {
  const a = (rel.assets || []).find((x) => x.name === name)
  if (!a) fail(`release ${rel.tag_name} has no ${name}`)
  return a.browser_download_url
}
function check(data, sumsText, name) {
  const want = sums(sumsText).get(name)
  if (!want) fail(`no checksum for ${name}`)
  if (want !== sha(data)) fail(`CHECKSUM MISMATCH for ${name}: expected ${want}, got ${sha(data)}`)
  console.log(`  ok ${name} sha256 ${want.slice(0, 16)}...`)
}

const work = mkdtempSync(join(tmpdir(), 'vd-win-tools-'))   // downloads live only here
try {
  mkdirSync(out, { recursive: true })
  const files = {}

  console.log('yt-dlp')
  const yt = await json('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest')
  if (!asset(yt, 'yt-dlp.exe').startsWith('https://github.com/yt-dlp/yt-dlp/releases/download/')) fail('unexpected yt-dlp url')
  const ytBin = await bytes(asset(yt, 'yt-dlp.exe'))
  check(ytBin, Buffer.from(await bytes(asset(yt, 'SHA2-256SUMS'))).toString('utf8'), 'yt-dlp.exe')
  writeFileSync(join(work, 'yt-dlp.exe'), ytBin)

  console.log('ffmpeg')
  const ff = await json('https://api.github.com/repos/yt-dlp/FFmpeg-Builds/releases/latest')
  const zipName = 'ffmpeg-master-latest-win64-gpl.zip'
  if (!asset(ff, zipName).startsWith('https://github.com/yt-dlp/FFmpeg-Builds/releases/download/')) fail('unexpected ffmpeg url')
  const zip = await bytes(asset(ff, zipName))
  check(zip, Buffer.from(await bytes(asset(ff, 'checksums.sha256'))).toString('utf8'), zipName)
  const zipPath = join(work, 'ffmpeg.zip'), exDir = join(work, 'x')
  writeFileSync(zipPath, zip); mkdirSync(exDir)
  const base = zipName.replace(/\.zip$/, '')
  // Only the two programs we need are extracted. The unzip tool is never given a path from inside the archive.
  const inZip = [`${base}/bin/ffmpeg.exe`, `${base}/bin/ffprobe.exe`]
  if (process.platform === 'win32') execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zipPath, '-C', exDir, '--strip-components', '2', ...inZip], { stdio: 'inherit' })
  else execFileSync('unzip', ['-q', '-j', '-o', zipPath, ...inZip, '-d', exDir], { stdio: 'inherit' })

  for (const f of WANT) {
    const src = join(work, f.startsWith('yt') ? '' : 'x', f)
    if (!existsSync(src) || statSync(src).size < 1e6) fail(`${f} missing or too small after download`)
    const dst = join(out, f), tmp = dst + '.new'
    writeFileSync(tmp, readFileSync(src)); renameSync(tmp, dst)
    files[f] = sha(readFileSync(dst))
  }
  writeFileSync(stamp, JSON.stringify({ ytdlp: yt.tag_name, ffmpeg: ff.tag_name, files }, null, 2))
  console.log(`Done: vendor/win/ (yt-dlp ${yt.tag_name}, ffmpeg build ${ff.tag_name})`)
} finally { rmSync(work, { recursive: true, force: true }) }
