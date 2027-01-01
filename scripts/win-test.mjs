// Real downloads with the real tools, from a small server on this computer: playlist buttons, stopping a live recording, Old TV.
// Made for Windows (GitHub runs it, see .github/workflows/windows-test.yml), and works on Mac too.
//   node scripts/win-test.mjs            the built code in out/
//   APP_EXE=<path> node scripts/win-test.mjs   a packaged app
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const win = process.platform === 'win32'
const bin = (n) => (win ? join(root, 'vendor', 'win', `${n}.exe`) : `/opt/homebrew/bin/${n}`)
const dir = mkdtempSync(join(tmpdir(), 'haho-win-')), media = join(dir, 'media'), save = join(dir, 'save'), ud = join(dir, 'ud')
const shots = process.env.VD_SHOTS || join(dir, 'shots')
for (const d of [media, save, ud, shots]) mkdirSync(d, { recursive: true })

const ff = (...a) => execFileSync(bin('ffmpeg'), ['-v', 'error', '-y', ...a], { stdio: ['ignore', 'inherit', 'inherit'] })
const probe = (f) => JSON.parse(execFileSync(bin('ffprobe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f], { encoding: 'utf8' }))
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
const names = () => walk(save).map((f) => basename(f)).sort()
const find = (n) => walk(save).find((f) => basename(f) === n)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 60000) {
  const t = Date.now()
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(`waited too long for: ${what}`); await wait(150) }
}
// Processes that still work in our folder.
function leftovers() {
  const out = win
    ? execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"name='yt-dlp.exe' or name='ffmpeg.exe'\" | ForEach-Object { $_.CommandLine }"], { encoding: 'utf8' })
    : execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').filter((l) => /yt-dlp|ffmpeg/.test(l) && l.includes(basename(dir))).join('\n')
  return out.trim()
}

// ---- the server ----
const SEG = 2, SEGS = 40, SLOW = 500e3 // bytes per second for the playlist videos
let base = '', liveSince = 0
const ranges = []
const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1))
  if (name === 'list.rss') {
    res.setHeader('content-type', 'application/rss+xml')
    const items = [1, 2, 3, 4, 5].map((n) => `<item><title>Clip ${n}</title><link>${base}/clip${n}.mp4</link><enclosure url="${base}/clip${n}.mp4" type="video/mp4"/></item>`).join('')
    return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Test list</title>${items}</channel></rss>`)
  }
  if (name === 'live.m3u8') {
    liveSince ||= Date.now()
    const last = Math.min(SEGS, 5 + Math.floor((Date.now() - liveSince) / 1000 / SEG)), first = Math.max(0, last - 5)
    res.setHeader('content-type', 'application/vnd.apple.mpegurl')
    const list = Array.from({ length: last - first }, (_, i) => `#EXTINF:${SEG}.0,\n${base}/seg${first + i}.ts`).join('\n')
    return res.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${SEG}\n#EXT-X-MEDIA-SEQUENCE:${first}\n${list}\n`)
  }
  const file = join(media, basename(name))
  let size = 0
  try { size = statSync(file).size } catch { res.statusCode = 404; return res.end() }
  const m = /^bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
  const from = m ? Number(m[1]) : 0, to = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (from >= size) { res.statusCode = 416; res.setHeader('content-range', `bytes */${size}`); return res.end() }
  if (m) { ranges.push([basename(name), from]); res.statusCode = 206; res.setHeader('content-range', `bytes ${from}-${to}/${size}`) }
  res.setHeader('content-type', file.endsWith('.ts') ? 'video/mp2t' : 'video/mp4'); res.setHeader('accept-ranges', 'bytes'); res.setHeader('content-length', to - from + 1)
  if (req.method === 'HEAD') return res.end()
  if (!name.startsWith('clip')) return createReadStream(file, { start: from, end: to }).pipe(res)
  const data = readFileSync(file).subarray(from, to + 1)
  let at = 0
  const timer = setInterval(() => { res.write(data.subarray(at, at + SLOW / 10)); at += SLOW / 10; if (at >= data.length) { clearInterval(timer); res.end() } }, 100)
  res.on('close', () => clearInterval(timer))
})

const ARABIC = 'الله يعلم ｜ Nasheed 🎵 By： Test', PLAIN = "allh y'lm Nasheed By Test"
let app, P
before(async () => {
  const tone = (d) => ['-f', 'lavfi', '-i', `sine=d=${d}`]
  const pic = (s, r, d) => ['-f', 'lavfi', '-i', `testsrc2=s=${s}:r=${r}:d=${d}`]
  const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']
  const vp9 = ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus']
  // About 5 MB each, so one download takes about 10 seconds.
  ff(...pic('640x360', 30, 20), ...tone(20), ...x264, '-b:v', '2M', '-minrate', '2M', '-maxrate', '2M', '-bufsize', '2M', '-x264-params', 'nal-hrd=cbr', '-movflags', '+faststart', join(media, 'clip1.mp4'))
  for (const n of [2, 3, 4, 5]) writeFileSync(join(media, `clip${n}.mp4`), readFileSync(join(media, 'clip1.mp4')))
  ff(...pic('640x360', 30, SEG * SEGS), ...tone(SEG * SEGS), ...x264, '-g', String(30 * SEG), '-keyint_min', String(30 * SEG), '-sc_threshold', '0', '-f', 'segment', '-segment_time', String(SEG), '-segment_format', 'mpegts', join(media, 'seg%d.ts'))
  ff(...pic('1920x1080', 60, 3), ...tone(3), ...vp9, join(media, 'fast.mp4'))
  ff(...pic('2560x1440', 30, 2), ...tone(2), '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc', ...vp9, '-profile:v', '2', join(media, 'hdr.mp4'))
  ff(...pic('1280x720', 30, 2), ...tone(2), ...x264, '-preset', 'veryfast', '-movflags', '+faststart', '-ac', '2', '-ar', '44100', join(media, 'good.mp4'))
  ff(...pic('1280x720', 30, 2), ...tone(2), ...x264, '-pix_fmt', 'yuvj420p', join(media, 'fullrange.mp4'))
  writeFileSync(join(media, `${ARABIC}.mp4`), readFileSync(join(media, 'fast.mp4')))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
  writeFileSync(join(ud, 'settings.json'), JSON.stringify({ folder: save, maxParallel: 3, appAutoUpdate: false, autoUpdate: false, options: { quality: '720' } }))
  const env = { ...process.env, VD_USER_DATA: ud, VD_NO_UPDATE: '1', VD_QUIET: '1' }
  app = await electron.launch(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [], env } : { args: [join(root, 'out/main/index.js')], env })
  P = await app.firstWindow()
  await P.waitForSelector('.folder strong')
}, { timeout: 180000 })
after(async () => {
  await app?.close().catch(() => {})
  server.closeAllConnections(); server.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
})
const shot = (n) => P.screenshot({ path: join(shots, `${n}.png`) })
const submit = async (url) => { await P.fill('input[aria-label="Video link"]', url); await P.click('button.go') }

test('playlist: pause, resume and cancel one video while the others go on', { timeout: 180000 }, async () => {
  await submit(`${base}/list.rss`)
  await P.locator('.sheet').waitFor({ timeout: 60000 })
  assert.equal(await P.locator('.sheet-list li').count(), 5)
  await P.click('.sheet-go')
  const card = P.locator('.card.group').first()
  const row = (n) => card.locator('.sub', { has: P.locator(`.sub-n:text-is("${n}")`) })
  const is = (n, s) => row(n).evaluate((e, c) => e.classList.contains(c), s)
  const press = async (n, label) => { await row(n).hover(); await row(n).locator(`button[aria-label="${label}"]`).click() }
  const part = (n) => walk(save).find((f) => basename(f).startsWith(`00${n} - `) && f.endsWith('.part'))
  const size = (n) => { const f = part(n); return f ? statSync(f).size : 0 }
  await until('three downloads with data', () => [1, 2, 3].every((n) => size(n) > 300e3))
  await shot('playlist-running')

  await press(2, 'Pause video')
  await row(2).locator('button[aria-label="Resume video"]').waitFor({ timeout: 15000 })
  await wait(700)
  const held = size(2)
  assert.ok(held > 0, 'the paused video keeps what it has')
  assert.ok(await is(1, 'running') && await is(3, 'running'), 'the others still run')
  await wait(1500)
  assert.equal(size(2), held, 'the paused download really stopped')
  await shot('playlist-paused')

  await press(3, 'Cancel video')
  await row(3).locator('button[aria-label="Retry video"]').waitFor({ timeout: 15000 })
  await until('the partial file of the cancelled video is gone', () => !names().some((f) => f.startsWith('003')), 8000)
  assert.ok(!(await is(1, 'cancelled')) && !(await is(4, 'cancelled')), 'only one is cancelled')

  await press(2, 'Resume video')
  await until('four videos done', async () => /4 of 5 done/.test(await card.locator('.sum').innerText()), 90000)
  assert.ok(ranges.some(([f, at]) => f === 'clip2.mp4' && at >= held - 1 && at > 0), `the paused video continued, it did not start again: ${JSON.stringify(ranges)}`)
  assert.deepEqual(names(), [1, 2, 4, 5].map((n) => `00${n} - clip${n}.mp4`))
  for (const f of walk(save)) assert.ok(readFileSync(f).length > 1e6 && Math.abs(Number(probe(f).format.duration) - 20) < 0.5, f)
  await shot('playlist-done')
  assert.equal(leftovers(), '', 'no tool is left running')
})

test('live: Stop recording gives a file that plays', { timeout: 120000 }, async () => {
  await submit(`${base}/live.m3u8`)
  const card = P.locator('.card', { has: P.locator('.live-badge') }).first()
  await card.waitFor({ timeout: 60000 })
  await until('the recording has data', () => walk(save).some((f) => basename(f).startsWith('live') && statSync(f).size > 500e3), 60000)
  await wait(3000)
  await shot('live-running')
  await card.locator('button:has-text("Stop recording")').click()
  const f = await until('the finished file', () => { const l = names().filter((n) => n.startsWith('live')); return l.length === 1 && /\.(mp4|mkv)$/.test(l[0]) && !/\.(temp|f[\w-]+)\./.test(l[0]) && leftovers() === '' && find(l[0]) }, 45000)
  await wait(500)
  const p = probe(f), d = Number(p.format.duration)
  console.log(`  recorded ${d.toFixed(1)} s`)
  assert.ok(d >= 5 && d <= 40, `duration ${d}`)
  assert.deepEqual(p.streams.map((s) => s.codec_type).sort(), ['audio', 'video'])
  ff('-i', f, '-f', 'null', '-') // every picture can be read
  assert.equal(await P.locator('.live-badge').count(), 0)
  await shot('live-done')
})

test('Old TV: normal, HDR and already good videos', { timeout: 180000 }, async () => {
  await P.locator('main [role=radiogroup][aria-label="Quality"]').getByRole('radio', { name: 'Old TV', exact: true }).click()
  const get = async (id, ext, name = id) => { await submit(`${base}/${encodeURIComponent(id)}.mp4`); return until(`${id} is ready`, async () => { const f = find(`${name}.${ext}`); return f && names().filter((n) => n.startsWith(`${name}.`)).length === 1 && (await P.evaluate(() => window.api.historyList())).some((h) => h.path === f && h.status === 'done') && f }, 90000) }
  const v = async (f) => { const [a, b] = probe(f).streams; return [a.codec_name, a.profile, a.width, a.height, a.pix_fmt, a.avg_frame_rate, b.codec_name] }
  assert.deepEqual(await v(await get('fast', 'mp4')), ['h264', 'High', 1920, 1080, 'yuv420p', '30/1', 'aac'])
  assert.equal((await v(await get(ARABIC, 'mp4', PLAIN)))[0], 'h264', 'Arabic letters, emoji and wide signs become a plain name')
  assert.equal((await v(await get('fullrange', 'mp4')))[4], 'yuv420p', 'full range colors')
  const hdr = await get('hdr', 'mp4')
  assert.deepEqual(await v(hdr), ['h264', 'High', 1920, 1080, 'yuv420p', '30/1', 'aac'])
  assert.equal(probe(hdr).streams[0].color_transfer, 'bt709', 'normal colors')
  assert.ok(readFileSync(await get('good', 'mp4')).equals(readFileSync(join(media, 'good.mp4'))), 'a good file is not touched')
  await shot('old-tv-done')
  assert.equal(leftovers(), '')
})
