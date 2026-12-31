// End-to-end test: drives the real built app (out/main/index.js) with Playwright.
import { FILE_NAME } from '../src/main/cleanname.ts'
import { _electron as electron } from 'playwright'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, existsSync, readFileSync, statSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRATCH = process.env.E2E_DIR || join(process.env.VD_SHOTS || join(tmpdir(), 'haho-e2e-shots'), 'work')
const SAVE = join(SCRATCH, 'downloads')
const SHOTS = join(SCRATCH, 'screenshots')
const SHOTS1 = process.env.E2E_SHOTS1 || join(process.env.VD_SHOTS || join(tmpdir(), 'haho-e2e-shots'), 'part1')
const SHOTS2 = process.env.E2E_SHOTS2 || join(process.env.VD_SHOTS || join(tmpdir(), 'haho-e2e-shots'), 'part2')
// The test windows are invisible and never take the focus. Set E2E_SHOW=1 to watch them.
if (!process.env.E2E_SHOW) process.env.VD_QUIET = '1'
const userData = mkdtempSync(join(tmpdir(), 'vd-e2e-'))
const ZOO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const BBB = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'
const PLAYLIST = 'https://www.youtube.com/playlist?list=PLPZtBorB0slZOaH4sZtBt_AkzyKURSiji' // found with yt-dlp --flat-playlist -J: 20 short test clips
const TED = 'https://www.ted.com/talks/ken_robinson_says_schools_kill_creativity'
// Subtitles: try the zoo video on YouTube first. YouTube sometimes answers 429 (too many requests) for subtitle files; then use a TED talk (cut to 20 s).
function pickSubs() {
  if (process.env.E2E_SUBS_URL) return { url: process.env.E2E_SUBS_URL, cut: { from: '0:00', to: '0:20' } }
  const d = mkdtempSync(join(tmpdir(), 'vd-subs-'))
  try {
    execFileSync('/opt/homebrew/bin/yt-dlp', ['--ignore-config', '--skip-download', '--write-subs', '--sub-langs', 'en', '-o', join(d, 'x'), ZOO], { stdio: 'pipe' })
    if (readdirSync(d).some((f) => f.endsWith('.vtt'))) return { url: ZOO, cut: {} }
  } catch { /* 429 or network */ } finally { rmSync(d, { recursive: true, force: true }) }
  console.log('  (YouTube subtitle files are rate limited right now, using TED instead)')
  return { url: TED, cut: { from: '0:00', to: '0:20' } }
}
const OTHER = 'https://www.dailymotion.com/video/x8mjkrm' // non-YouTube site; vimeo fails TLS on this network

rmSync(SAVE, { recursive: true, force: true })
mkdirSync(SAVE, { recursive: true }); mkdirSync(SHOTS, { recursive: true }); mkdirSync(SHOTS1, { recursive: true }); mkdirSync(SHOTS2, { recursive: true })
const writeSettings = (quality) => writeFileSync(join(userData, 'settings.json'), JSON.stringify({ folder: SAVE, quality }))

let app, page
async function launch(quality) {
  if (quality) writeSettings(quality)
  app = await electron.launch({ args: [join(root, 'out/main/index.js')], env: { ...process.env, VD_USER_DATA: userData, VD_NO_UPDATE: '1' } })
  page = await app.firstWindow()
  await page.waitForSelector('input[aria-label="Video link"]')
  // wait until settings loaded into the UI
  await page.waitForSelector('.folder strong')
}
const shot = (name) => page.screenshot({ path: join(SHOTS, name) })
// Files live in a site subfolder (SAVE/YouTube/...). files() lists all files below SAVE, as paths relative to SAVE.
const walk = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(dir, join(rel, e.name)) : [join(rel, e.name)])
const files = () => walk(SAVE)
const cleanFolder = () => readdirSync(SAVE).forEach((f) => rmSync(join(SAVE, f), { force: true, recursive: true }))
// Waits for the new card, so ".card".last() is never the finished card of the test before.
const submit = async (url) => {
  const before = await page.locator('.card').count()
  await page.fill('input[aria-label="Video link"]', url); await page.click('button.go')
  await page.waitForFunction((n) => document.querySelectorAll('.card').length > n, before, { timeout: 15000 })
}
const duration = (f) => parseFloat(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(SAVE, f)], { encoding: 'utf8' }))
const streams = (f) => execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:stream_disposition=attached_pic', '-of', 'json', join(SAVE, f)], { encoding: 'utf8' })
const shot1 = (name) => page.screenshot({ path: join(SHOTS1, name) })
const shot2 = (name, p = page) => p.screenshot({ path: join(SHOTS2, name) })

// Layout check: nothing scrolls sideways and nothing sticks out of the window. Glows are decoration inside a clipped box.
async function assertLayout(label, p = page) {
  await p.waitForTimeout(450)
  const r = await p.evaluate(() => {
    const W = window.innerWidth, bad = []
    if (document.scrollingElement.scrollLeft !== 0) bad.push(`page scrollLeft ${document.scrollingElement.scrollLeft}`)
    for (const sel of ['.app', 'main', '.sheet', '.sheet-list', '.panel', '.panel-body']) {
      const e = document.querySelector(sel)
      if (e && (e.scrollLeft !== 0 || e.scrollWidth > e.clientWidth + 1)) bad.push(`${sel} scrollLeft ${e.scrollLeft} scrollWidth ${e.scrollWidth} > ${e.clientWidth}`)
    }
    for (const e of document.querySelectorAll('*')) {
      if (e.closest('.glows') || e.classList.contains('sr')) continue
      const b = e.getBoundingClientRect()
      if (b.width > 0 && (b.right > W + 0.5 || b.left < -0.5)) bad.push(`${e.tagName}.${e.className} ${Math.round(b.left)}..${Math.round(b.right)} of ${W}`)
    }
    return bad.slice(0, 8)
  })
  assert.deepEqual(r, [], `layout (${label})`)
}
const longText = (sel, p = page) => p.evaluate((s) => { const e = document.querySelector(s); if (e) e.textContent = 'W'.repeat(400); return !!e }, sel)
const ellipsized = (sel, p = page) => p.evaluate((s) => { const e = document.querySelector(s); const c = getComputedStyle(e); return e.scrollWidth > e.clientWidth && c.textOverflow === 'ellipsis' && c.overflow === 'hidden' }, sel)

// Extra app instances (own user data) for fake tools and the update test.
const extraApps = []
async function launchExtra({ settings = {}, env = {}, noUpdate = true, history } = {}) {
  const ud = mkdtempSync(join(tmpdir(), 'vd-extra-'))
  if (history) writeFileSync(join(ud, 'history.json'), JSON.stringify(history))
  writeFileSync(join(ud, 'settings.json'), JSON.stringify({ folder: SAVE, ...settings }))
  const e = { ...process.env, VD_USER_DATA: ud, ...env }
  if (noUpdate) e.VD_NO_UPDATE = '1'; else delete e.VD_NO_UPDATE
  const a = await electron.launch({ args: [join(root, 'out/main/index.js')], env: e })
  const p = await a.firstWindow()
  await p.waitForSelector('.folder strong')
  const x = { a, p, ud, close: async () => { await a.close().catch(() => {}); rmSync(ud, { recursive: true, force: true }) } }
  extraApps.push(x)
  return x
}
// A fake yt-dlp: records its arguments, answers probes by mode. It never reads any cookies.
function makeFake(dir) {
  const f = join(dir, 'fake-yt-dlp')
  writeFileSync(f, `#!/bin/bash
[ "$1" = "--version" ] && { echo fake; exit 0; }
[ "$1" = "--help" ] && exit 0
echo "$@" >> "$VD_FAKE_LOG"
THUMB="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%2290%22%3E%3Crect width=%22160%22 height=%2290%22 fill=%22%235b7fb0%22/%3E%3Ccircle cx=%2280%22 cy=%2245%22 r=%2224%22 fill=%22%23ffffff%22 fill-opacity=%22.5%22/%3E%3C/svg%3E"
if [[ " $* " == *" -J "* ]]; then
  if [ "$VD_FAKE_MODE" = "upcoming" ]; then echo '{"_type":"video","title":"Big show later","is_upcoming":true,"live_status":"is_upcoming","extractor_key":"Youtube","webpage_url_domain":"youtube.com"}'; exit 0; fi
  if [ "$VD_FAKE_MODE" = "cookies" ]; then echo "ERROR: PermissionError: [Errno 1] Operation not permitted: '/Users/x/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'" >&2; exit 1; fi
  T="\${VD_FAKE_TITLE:-Fake video}"
  if [ -n "$VD_FAKE_SIZE" ]; then echo "{\\"_type\\":\\"video\\",\\"title\\":\\"$T\\",\\"thumbnail\\":\\"$THUMB\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"formats\\":[{\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"mp4a\\",\\"height\\":720,\\"filesize\\":$VD_FAKE_SIZE}]}"; exit 0; fi
  echo "{\\"_type\\":\\"video\\",\\"title\\":\\"$T\\",\\"thumbnail\\":\\"$THUMB\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\"}"; exit 0
fi
if [ "$VD_FAKE_MODE" = "ok" ] || [ "$VD_FAKE_MODE" = "prog" ]; then
  T="\${VD_FAKE_TITLE:-Fake video}"; f="$VD_FAKE_OUT/$T.mp4"; mkdir -p "$VD_FAKE_OUT"
  echo "VDMETA {\\"title\\":\\"$T\\",\\"thumbnail\\":\\"$THUMB\\",\\"filename\\":\\"$f\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\"}"
  if [ "$VD_FAKE_MODE" = "prog" ]; then echo "VDPROG| 40.0%|1.00MiB/s|00:03"; trap 'exit 130' INT TERM; sleep 60 & wait; exit 0; fi
  head -c 200000 /dev/zero > "$f"
  echo "VDPROG|100.0%|1.00MiB/s|00:00"; echo "VDFILE $f"; exit 0
fi
if [ "$VD_FAKE_MODE" = "fail" ]; then echo "ERROR: [youtube] x: Video unavailable" >&2; exit 1; fi
trap 'exit 130' INT TERM
sleep 60 & wait
`)
  chmodSync(f, 0o755)
  return f
}

before(async () => { await launch('best') })
after(async () => { await app?.close(); for (const x of extraApps) await x.close(); rmSync(userData, { recursive: true, force: true }) })

test('0. empty state and folder button', async () => {
  assert.equal(await page.locator('.empty').innerText(), 'Downloads show up here')
  assert.equal(await page.locator('.folder strong').innerText(), 'downloads')
  await app.evaluate(({ dialog }) => {
    globalThis.__picked = 0
    dialog.showOpenDialog = async () => { globalThis.__picked++; return { canceled: true, filePaths: [] } }
  })
  await page.click('.folder .text-btn')
  await page.waitForTimeout(300)
  assert.equal(await app.evaluate(() => globalThis.__picked), 1)
})

test('0b. main screen: top bar, empty history, layout', async () => {
  await assertLayout('empty main')
  await shot2('main-empty.png')
  assert.deepEqual(await page.locator('.nav [role=tab]').allInnerTexts(), ['Downloads', 'History'])
  assert.equal(await page.locator('.nav [role=tab][aria-selected=true]').innerText(), 'Downloads')
  assert.equal(await page.locator('.nav .nav-ind').count(), 1, 'one sliding pill')
  await page.click('.nav [role=tab]:has-text("History")')
  await page.locator('.empty:has-text("Your finished downloads show up here")').waitFor()
  assert.equal(await page.locator('.nav [role=tab][aria-selected=true]').innerText(), 'History')
  assert.equal(await page.locator('.nav [role=tab][aria-selected=true] .nav-ind').count(), 1)
  await page.click('.nav [role=tab]:has-text("Downloads")')
  await page.waitForSelector('.folder strong')
  assert.equal(await page.locator('.empty').innerText(), 'Downloads show up here')
  // the old bug: the page could be pushed sideways by scrollIntoView or focus
  assert.equal(await page.evaluate(() => { const a = document.querySelector('.app'); a.scrollLeft = 70; a.scrollTo(70, 0); document.scrollingElement.scrollLeft = 70; return a.scrollLeft + document.scrollingElement.scrollLeft }), 0, 'cannot scroll sideways')
})

test('1. video 720p', { timeout: 180000 }, async () => {
  await page.click('[role=radio]:has-text("720p")')
  assert.equal(await page.locator('main [role=radiogroup][aria-label="Quality"] [aria-checked=true]').innerText(), '720p')
  assert.equal(await page.locator('main .seg .ind').count(), 2, 'one sliding pill in the Video/Audio switch and one in the quality pills')
  assert.equal(await page.locator('main .seg [role=radio].on .ind').count(), 2, 'indicator sits in the selected pill')
  await submit(ZOO)
  const card = page.locator('.card').last()
  await card.waitFor()
  await page.waitForFunction(() => /Me at the zoo/.test(document.querySelector('.card .title')?.textContent || ''), null, { timeout: 60000 })
  await card.locator('.thumb img').waitFor({ timeout: 30000 })
  assert.ok(await page.evaluate(() => new Promise((r) => { const i = document.querySelector('.card .thumb img'); i.complete && i.naturalWidth ? r(true) : (i.onload = () => r(true), i.onerror = () => r(false)) })), 'thumbnail loads')
  let shotDone = false, maxPct = 0
  const t0 = Date.now()
  while (Date.now() - t0 < 120000) {
    if (await card.locator('.check').count()) break
    const t = await card.locator('.percent').first().innerText({ timeout: 500 }).catch(() => '')
    const n = parseInt(t) || 0
    maxPct = Math.max(maxPct, n)
    await page.waitForTimeout(150)
  }
  await card.locator('.check').waitFor({ timeout: 5000 })
  await card.locator('button:has-text("Show in Finder")').waitFor()
  await page.waitForTimeout(800)
  await shot('finished-card.png')
  assert.ok(await card.locator('.ok').innerText().then((t) => /Saved/.test(t)))
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `mp4 files: ${files()}`)
  assert.ok(mp4[0].startsWith('YouTube/'), `YouTube download should land in SAVE/YouTube: ${mp4[0]}`)
  const d = duration(mp4[0]); assert.ok(d > 17 && d < 21, `duration ${d}`)
  console.log(`  720p ok, max percent seen ${maxPct}, running screenshot ${shotDone}`)
})

test('2. audio mp3', { timeout: 180000 }, async () => {
  cleanFolder()
  await page.click('main [aria-label="Type"] [role=radio]:has-text("Audio")')
  assert.equal(await page.locator('main [aria-label="Type"] [aria-checked=true]').innerText(), 'Audio')
  await submit(ZOO)
  const card = page.locator('.card').last()
  await card.locator('.check').waitFor({ timeout: 120000 })
  await card.locator('button:has-text("Show in Finder")').waitFor()
  assert.match(await card.locator('.title').innerText(), /Me at the zoo/)
  const mp3 = files().filter((f) => f.endsWith('.mp3'))
  assert.equal(mp3.length, 1, `files: ${files()}`)
  const d = duration(mp3[0]); assert.ok(d > 17 && d < 21, `duration ${d}`)
})

test('3. bad link', { timeout: 90000 }, async () => {
  await submit('https://example.com/not-a-video')
  const card = page.locator('.card').last()
  await card.locator('.error-text').waitFor({ timeout: 80000 })
  const msg = await card.locator('.error-text').innerText()
  console.log('  message:', msg)
  assert.ok(msg.length < 120 && !/ERROR|Traceback|yt-dlp|\[generic\]|http/i.test(msg), msg)
  await page.waitForTimeout(600)
  await shot('error-card.png')
})

test('4. not a link', async () => {
  const before = await page.locator('.card').count()
  await page.fill('input[aria-label="Video link"]', 'hello')
  await page.keyboard.press('Enter')
  const hint = await page.locator('.hint').innerText()
  console.log('  message:', hint)
  assert.match(hint, /link/i)
  assert.equal(await page.locator('.card').count(), before, 'no card added')
})

test('5. cancel', { timeout: 120000 }, async () => {
  cleanFolder()
  await page.fill('input[aria-label="Video link"]', '')
  await page.click('main [aria-label="Type"] [role=radio]:has-text("Video")')
  await page.click('[role=radio]:has-text("Best")')
  await submit(BBB)
  const card = page.locator('.card').last()
  await page.waitForFunction(() => (parseInt(document.querySelector('.card .percent')?.textContent || '0') || 0) >= 1, null, { timeout: 90000 })
  await page.waitForTimeout(1500)
  const p1 = parseInt(await card.locator('.percent').innerText()) || 0
  await shot('running-card.png')
  await page.waitForTimeout(2500)
  const p2 = parseInt(await card.locator('.percent').innerText()) || 0
  assert.ok(p2 > p1, `percent should go up: ${p1} -> ${p2}`)
  await card.locator('button[aria-label="Cancel download"]').click()
  await card.locator('text=Cancelled').waitFor({ timeout: 15000 })
  await page.waitForTimeout(1500)
  assert.deepEqual(files(), [], `leftovers: ${files()}`)
})

test('6. quality remembered after restart', async () => {
  await page.click('[role=radio]:has-text("1080p")')
  await page.waitForTimeout(300)
  await app.close()
  await launch()
  assert.equal(await page.locator('main [role=radiogroup][aria-label="Quality"] [aria-checked=true]').innerText(), '1080p')
})

// ---------------- part 1 features ----------------
const DEFAULTS = { quality: 'Best', vf: 'MP4', af: 'MP3', subs: 'Off', lang: 'en', extras: false, sponsor: false, from: '', to: '' }
// The options now live only in Settings (Default options), so these helpers work inside .panel.
const openSettings = async () => { await page.click('button[aria-label="Settings"]'); await page.locator('.panel').waitFor(); await page.waitForTimeout(450) }
const closeSettings = async () => { await page.click('.panel .back'); await page.locator('.panel').waitFor({ state: 'detached' }) }
const group = (name) => page.locator(`.panel [role=radiogroup][aria-label="${name}"]`)
async function configure(c = {}) {
  const o = { ...DEFAULTS, ...c }
  await openSettings()
  if (o.quality === 'Audio') {
    await group('Type').getByRole('radio', { name: 'Audio', exact: true }).click()
    await group('Audio format').getByRole('radio', { name: o.af, exact: true }).click()
  } else {
    await group('Type').getByRole('radio', { name: 'Video', exact: true }).click()
    await group('Quality').getByRole('radio', { name: o.quality, exact: true }).click()
    await group('Video format').getByRole('radio', { name: o.vf, exact: true }).click()
  }
  await group('Subtitles').getByRole('radio', { name: o.subs, exact: true }).click()
  if (o.subs !== 'Off') await page.fill('#s-sublang', o.lang)
  for (const [label, want] of [['Add cover and details', o.extras], ['Skip sponsor parts (YouTube)', o.sponsor]]) {
    const sw = page.locator(`.panel [role=switch]:has-text("${label}")`)
    if ((await sw.getAttribute('aria-checked') === 'true') !== want) await sw.click()
  }
  await page.fill('.panel input[aria-label="From"]', o.from); await page.fill('.panel input[aria-label="To"]', o.to)
  await closeSettings()
}
const waitCard = async (cardLoc, timeout = 150000) => {
  try { await cardLoc.locator('.check').waitFor({ timeout }) } catch (e) { throw new Error(`card did not finish: ${await cardLoc.innerText().catch(() => '')}\n${e.message}`) }
  await cardLoc.locator('button:has-text("Show in Finder")').waitFor() }

test('7. options in Settings, validation and settings file', async () => {
  cleanFolder()
  assert.equal(await page.locator('.opt-head').count(), 0, 'main page has no options box')
  assert.equal(await page.locator('#opt-body').count(), 0)
  await openSettings()
  const labels = await group('Quality').locator('[role=radio]').allInnerTexts()
  assert.deepEqual(labels, ['Best', '4K', '1080p', '720p', 'Old TV'])
  assert.deepEqual(await group('Type').locator('[role=radio]').allInnerTexts(), ['Video', 'Audio'])
  assert.deepEqual(await group('Video format').locator('[role=radio]').allInnerTexts(), ['MP4', 'MKV'])
  assert.deepEqual(await group('Subtitles').locator('[role=radio]').allInnerTexts(), ['Off', 'Save as file', 'Put inside video'])
  await group('Type').getByRole('radio', { name: 'Audio', exact: true }).click()
  assert.deepEqual(await group('Audio format').locator('[role=radio]').allInnerTexts(), ['MP3', 'M4A', 'FLAC'])
  assert.equal(await group('Video format').count(), 0)
  await group('Type').getByRole('radio', { name: 'Video', exact: true }).click()
  await group('Quality').getByRole('radio', { name: '720p', exact: true }).click()
  assert.equal(await group('Video format').count(), 1)
  await group('Subtitles').getByRole('radio', { name: 'Save as file', exact: true }).click()
  assert.equal(await page.inputValue('#s-sublang'), 'en')
  await group('Subtitles').getByRole('radio', { name: 'Off', exact: true }).click()
  // invalid cut: inline message, nothing is started
  await page.fill('.panel input[aria-label="From"]', 'abc')
  assert.match(await page.locator('.cut-error').innerText(), /mm:ss/)
  await closeSettings()
  const n = await page.locator('.card').count()
  await page.fill('input[aria-label="Video link"]', ZOO)
  await page.click('button.go')
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.card').count(), n, 'no card for invalid cut')
  await page.locator('.panel').waitFor() // a cut error opens Settings
  await page.fill('.panel input[aria-label="From"]', '0:10'); await page.fill('.panel input[aria-label="To"]', '0:05')
  assert.match(await page.locator('.cut-error').innerText(), /after/)
  await page.fill('.panel input[aria-label="From"]', ''); await page.fill('.panel input[aria-label="To"]', '')
  assert.equal(await page.locator('.cut-error').count(), 0)
  await shot1('options-open.png')
  await closeSettings()
  await page.fill('input[aria-label="Video link"]', '')
  await page.waitForTimeout(700)
  const st = JSON.parse((await import('node:fs')).readFileSync(join(userData, 'settings.json'), 'utf8'))
  assert.equal(st.maxParallel, 3)
  assert.equal(st.options.quality, '720'); assert.equal(st.options.videoFormat, 'mp4')
})

let playlistFolder = ''
test('8. playlist: pick 2 items, numbered files in a subfolder', { timeout: 300000 }, async (t) => {
  cleanFolder()
  await configure({ quality: '720p' })
  await page.fill('input[aria-label="Video link"]', PLAYLIST)
  await page.click('button.go')
  await page.locator('.sheet').waitFor({ timeout: 120000 })
  const title = await page.locator('.sheet-title').innerText()
  const count = await page.locator('.sheet-list li').count()
  console.log(`  playlist "${title}", ${count} items`)
  assert.ok(count >= 4)
  assert.match(await page.locator('.sheet-sub').innerText(), new RegExp(`${count} videos`))
  assert.equal(await page.locator('.sheet .cb:checked').count(), count, 'all selected at first')
  await page.click('.sheet button:has-text("Select none")')
  assert.equal(await page.locator('.sheet .cb:checked').count(), 0)
  assert.equal(await page.locator('.sheet-go').isDisabled(), true)
  await page.click('.sheet button:has-text("Select all")')
  assert.equal(await page.locator('.sheet .cb:checked').count(), count)
  await page.click('.sheet button:has-text("Select none")')
  // choose two short ones
  const short = await page.$$eval('.sheet-list .prow', (rows) => rows.map((r, i) => ({ i, d: r.querySelector('.pdur')?.textContent || '' }))
    .filter((x) => /^0:(0\d|1[0-5])$/.test(x.d)).map((x) => x.i))
  assert.ok(short.length >= 2, `short items: ${short}`)
  for (const i of short.slice(0, 2)) await page.locator('.sheet-list .prow').nth(i).locator('.cb').check()
  await page.waitForTimeout(600)
  await assertLayout('playlist sheet')
  await shot1('playlist-sheet.png'); await shot2('playlist-sheet.png')
  // long titles must be cut with an ellipsis, not push the layout
  assert.ok(await longText('.sheet-title')); assert.ok(await longText('.sheet-list .prow .ptitle'))
  await assertLayout('playlist sheet, long titles')
  assert.ok(await ellipsized('.sheet-title'), 'sheet title ellipsis')
  await page.locator('.sheet-list .prow').first().locator('.cb').check()
  await page.locator('.sheet-list .prow').first().locator('.cb').uncheck()
  await assertLayout('playlist sheet after ticking')
  assert.equal(await page.locator('.sheet-go').innerText(), 'Download 2 videos')
  // One at a time, so "1 of 2 done" is on screen long enough to be seen.
  await page.evaluate(() => window.api.setSettings({ maxParallel: 1 }))
  t.after(() => page.evaluate(() => window.api.setSettings({ maxParallel: 3 })))
  await page.click('.sheet-go')
  await page.locator('.sheet').waitFor({ state: 'detached' })
  const card = page.locator('.card.group').first()
  await card.waitFor()
  assert.equal(await card.locator('.title').innerText(), title)
  assert.equal(await page.locator('.card.group').count(), 1, 'one group card only')
  assert.equal(await card.locator('.sub').count(), 2)
  // While the batch runs: one video shows as running, then the count moves to 1 before the batch ends.
  await card.locator('.sub.running').first().waitFor({ timeout: 120000 })
  await page.waitForFunction(() => {
    const t = document.querySelector('.card.group')?.textContent || ''
    return /1 of 2 done/.test(t) && !!document.querySelector('.card.group.running, .card.group .sub.running')
  }, null, { timeout: 180000 })
  await shot1('playlist-group-expanded.png'); await shot2('playlist-group-expanded.png')
  await assertLayout('group card expanded')
  assert.ok(await longText('.card.group .title')); assert.ok(await longText('.card.group .sub-t'))
  await assertLayout('group card, long titles')
  assert.ok(await ellipsized('.card.group .title'), 'card title ellipsis'); assert.ok(await ellipsized('.card.group .sub-t'), 'sub title ellipsis')
  await waitCard(card, 240000)
  assert.match(await card.innerText(), /2 of 2 done/)
  assert.equal(await card.locator('.sub.done').count(), 2)
  assert.deepEqual(readdirSync(SAVE).filter((f) => !f.startsWith('.')), ['YouTube'], 'one site folder at top level')
  const dirs = readdirSync(join(SAVE, 'YouTube')).filter((f) => !f.startsWith('.'))
  assert.equal(dirs.length, 1, `inside YouTube: ${dirs}`)
  playlistFolder = join('YouTube', dirs[0])
  const inside = readdirSync(join(SAVE, playlistFolder)).filter((f) => f.endsWith('.mp4')).sort()
  console.log('  files:', inside.join(' | '))
  assert.equal(inside.length, 2)
  for (const f of inside) assert.match(f, /^\d{3} - .+\.mp4$/)
  assert.equal(readdirSync(join(SAVE, playlistFolder)).length, 2, 'no leftovers')
  // collapse and expand
  await card.locator('.expand').click(); await card.locator('.subs').waitFor({ state: 'detached' })
  await card.locator('.expand').click(); await card.locator('.subs').waitFor()
  assert.match(await card.locator('.badge').innerText(), /youtube/i)
})

// A yt-dlp stand-in for the batch test: probes go to the real yt-dlp (real list, real thumbnails), downloads are slow fake ones
// that write a .part file while they run, so the buttons can be tried without racing a fast real download.
function makeSlowDownloader(dir) {
  const f = join(dir, 'slow-yt-dlp')
  writeFileSync(f, `#!/bin/bash
for a in "$@"; do case "$a" in -J|--version|--help) exec /opt/homebrew/bin/yt-dlp "$@";; esac; done
echo "$@" >> "$VD_FAKE_LOG"
out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
t='${FILE_NAME}'; final="\${out//"\$t"/Clip}"; final="\${final//%(ext)s/mp4}"; final="\${final//%%/%}"
mkdir -p "$(dirname "$final")"
echo "VDMETA {\\"title\\":\\"Clip\\",\\"thumbnail\\":\\"\\",\\"filename\\":\\"$final\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"playlist_index\\":null}"
echo partial > "$final.part"
trap 'exit 143' TERM INT
n=\${VD_FAKE_STEPS:-28}
for ((i=1;i<=n;i++)); do sleep 0.25; echo "VDPROG|$((i*100/n)).0%|1.00MiB/s|00:0$(( (n-i)/4 ))"; done
mv "$final.part" "$final"
echo "VDFILE $final"
`)
  chmodSync(f, 0o755)
  return f
}

test('8b. batch: each video is its own download with its own buttons', { timeout: 420000 }, async () => {
  cleanFolder()
  const dir = mkdtempSync(join(tmpdir(), 'vd-slow-'))
  const log = join(dir, 'args.log')
  const x = await launchExtra({ settings: { maxParallel: 1 }, env: { VD_YTDLP: makeSlowDownloader(dir), VD_FAKE_LOG: log } })
  const P = x.p
  await P.fill('input[aria-label="Video link"]', PLAYLIST)
  await P.click('button.go')
  await P.locator('.sheet').waitFor({ timeout: 120000 })
  await P.click('.sheet button:has-text("Select none")')
  for (const i of [0, 1, 2]) await P.locator('.sheet-list .prow').nth(i).locator('.cb').check()
  await P.click('.sheet-go')
  await P.locator('.sheet').waitFor({ state: 'detached' })
  const card = P.locator('.card.group').first()
  await card.waitFor()
  const idxs = (await card.locator('.sub-n').allInnerTexts()).map(Number).sort((a, b) => a - b)
  assert.equal(idxs.length, 3)
  const [i1, i2, i3] = idxs
  const row = (n) => card.locator('.sub', { has: P.locator(`.sub-n:text-is("${n}")`) })
  const order = () => card.locator('.sub').evaluateAll((els) => els.map((e) => e.className.replace('sub ', '').split(' ')[0]))
  const orderNums = () => card.locator('.sub-n').allInnerTexts().then((l) => l.map(Number))
  const sumText = () => card.locator('.sum').innerText()
  const settle = () => P.waitForTimeout(800)
  const partials = () => walk(SAVE).filter((f) => /\.part$/.test(f))

  // 1. The first video runs, the others wait (limit 1). Rows: running first, then waiting, in list order.
  await P.waitForSelector('.card.group .sub.running', { timeout: 60000 })
  await settle()
  assert.deepEqual(await order(), ['running', 'waiting', 'waiting'])
  assert.deepEqual(await orderNums(), [i1, i2, i3])
  assert.equal(await sumText(), '0 of 3 done · 1 downloading · 2 waiting')
  assert.ok(await card.locator('.sub-thumb img').count() >= 1, 'list thumbnails are shown')
  assert.equal(await card.locator('.sub.running .bar').count(), 1)
  assert.match(await card.locator('.sub.running .sub-meta').innerText(), /1\.0 MB\/s/)
  // 2. Pause the running one. The next one takes its place and the paused one keeps its partial file.
  await row(i1).hover()
  await row(i1).locator('button[aria-label="Pause video"]').click()
  await row(i1).locator('button[aria-label="Resume video"]').waitFor({ timeout: 20000 })
  await settle()
  assert.deepEqual(await order(), ['running', 'paused', 'waiting'])
  assert.deepEqual(await orderNums(), [i2, i1, i3], 'running, paused, waiting')
  assert.equal(await sumText(), '0 of 3 done · 1 downloading · 1 paused · 1 waiting')
  assert.equal(await row(i1).locator('.sub-actions').evaluate((e) => getComputedStyle(e).opacity), '1', 'buttons always visible on a paused row')
  assert.match(await row(i1).locator('.sub-meta').innerText(), /Paused/)
  assert.ok(partials().some((f) => f.includes(`${String(i1).padStart(3, '0')} - `)), `paused video keeps its partial file: ${partials()}`)
  assert.equal(await row(i3).locator('.sub-actions').evaluate((e) => getComputedStyle(e).opacity), '0', 'buttons hidden until hover on a waiting row')
  await assertLayout('batch with a paused video', P)
  await shot1('batch-paused.png'); await shot2('batch-paused.png', P)
  // 3. Resume it: it waits its turn (list order, before the third).
  await row(i1).locator('button[aria-label="Resume video"]').click()
  await settle()
  assert.deepEqual(await order(), ['running', 'waiting', 'waiting'])
  assert.equal(await sumText(), '0 of 3 done · 1 downloading · 2 waiting')
  // 4. Cancel the third, retry it, cancel it again and use the group button.
  await row(i3).hover()
  await row(i3).locator('button[aria-label="Cancel video"]').click()
  await row(i3).locator('button[aria-label="Retry video"]').waitFor()
  await settle()
  assert.deepEqual(await order(), ['running', 'waiting', 'cancelled'])
  assert.equal(await sumText(), '0 of 3 done · 1 downloading · 1 waiting · 1 cancelled')
  assert.equal(await card.locator('button:has-text("Retry failed")').count(), 1)
  await shot1('batch-cancelled.png'); await shot2('batch-cancelled.png', P)
  await row(i3).locator('button[aria-label="Retry video"]').click()
  await settle()
  assert.equal(await card.locator('button:has-text("Retry failed")').count(), 0, 'no retry button when nothing failed')
  await row(i3).locator('button[aria-label="Cancel video"]').click()
  await card.locator('button:has-text("Retry failed")').click()
  await settle()
  assert.equal(await row(i3).evaluate((e) => e.classList.contains('waiting')), true)
  // 5. Cancel the running one: its partial file goes, the next one starts.
  const runN = Number((await card.locator('.sub.running .sub-n').innerText()))
  await row(runN).hover()
  await row(runN).locator('button[aria-label="Cancel video"]').click()
  await row(runN).locator('button[aria-label="Retry video"]').waitFor({ timeout: 20000 })
  await settle()
  assert.ok(await card.locator('.sub.running').count() === 1, 'the next video started')
  assert.equal(await row(runN).evaluate((e) => e.classList.contains('cancelled')), true)
  assert.ok(!partials().some((f) => f.includes(`${String(runN).padStart(3, '0')} - `)), `no partial left for the cancelled video: ${partials()}`)
  // 6. Remove the cancelled one from the batch.
  await row(runN).hover()
  await row(runN).locator('button[aria-label="Remove video"]').click()
  await P.waitForFunction(() => document.querySelectorAll('.card.group .sub').length === 2, null, { timeout: 10000 })
  assert.match(await sumText(), /^0 of 2 done/)
  // 7. The rest finishes. Done rows end at the bottom, the summary and the files agree.
  await P.waitForFunction(() => /2 of 2 done/.test(document.querySelector('.card.group')?.textContent || ''), null, { timeout: 120000 })
  await waitCard(card, 120000)
  await settle()
  assert.equal(await sumText(), '2 of 2 done')
  assert.deepEqual(await order(), ['done', 'done'])
  await shot1('batch-done.png'); await shot2('batch-done.png', P)
  const left = [i1, i2, i3].filter((n) => n !== runN)
  const folder = join(SAVE, 'YouTube', readdirSync(join(SAVE, 'YouTube'))[0])
  const got = readdirSync(folder).sort()
  console.log('  batch files:', got.join(' | '))
  assert.deepEqual(got, left.map((n) => `${String(n).padStart(3, '0')} - Clip.mp4`), 'one numbered file per finished video, nothing else')
  const h = (await P.evaluate(() => window.api.historyList()))[0]
  assert.equal(h.count, 2); assert.equal(h.status, 'done'); assert.equal(h.path, folder)
  // Each video was its own process with its own link and its own number.
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean)
  assert.ok(calls.every((c) => c.includes('--no-playlist') && !c.includes('--playlist-items') && /watch\?v=/.test(c)), calls.join('\n'))
  assert.ok(calls.some((c) => c.includes(`/${String(left[0]).padStart(3, '0')} - ${FILE_NAME}.%(ext)s`)))
  // 8. Remove the card.
  await card.locator('button[aria-label="Remove from list"]').click()
  await P.waitForFunction(() => document.querySelectorAll('.card').length === 0)
  await x.close()
  rmSync(dir, { recursive: true, force: true })
})

// ---------------- preview, Video/Audio switch, reorder ----------------
// A yt-dlp stand-in that counts probes and runs slow fake downloads. VD_FAKE_CANNED=1: probes answer from a canned file (no network),
// otherwise they go to the real yt-dlp. The log gets "PROBE <url>" and "DL <url>" lines.
function makeToolkit(dir) {
  const f = join(dir, 'toolkit-yt-dlp')
  writeFileSync(f, `#!/bin/bash
[ "$1" = "--version" ] && { echo fake; exit 0; }
[ "$1" = "--help" ] && exit 0
url="\${@: -1}"; id="\${url##*v=}"
if [[ " $* " == *" -J "* ]]; then
  echo "PROBE $url" >> "$VD_FAKE_LOG"
  if [ -n "$VD_FAKE_CANNED" ]; then
    if [ "$id" = "low" ]; then
      echo "{\\"_type\\":\\"video\\",\\"title\\":\\"Clip $id\\",\\"duration\\":30,\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"formats\\":[{\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":240,\\"filesize\\":5000000},{\\"vcodec\\":\\"none\\",\\"acodec\\":\\"mp4a\\",\\"filesize\\":4000000}]}"
      exit 0
    fi
    echo "{\\"_type\\":\\"video\\",\\"title\\":\\"Clip $id\\",\\"duration\\":252,\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"formats\\":[{\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":2160,\\"filesize\\":900000000},{\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":1080,\\"filesize\\":80000000},{\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":720,\\"filesize\\":40000000},{\\"vcodec\\":\\"none\\",\\"acodec\\":\\"mp4a\\",\\"filesize\\":4000000}]}"
    exit 0
  fi
  exec /opt/homebrew/bin/yt-dlp "$@"
fi
echo "DL $url" >> "$VD_FAKE_LOG"
out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
t='${FILE_NAME}'; final="\${out//"\$t"/Clip}"; final="\${final//%(ext)s/mp4}"; final="\${final//%%/%}"
mkdir -p "$(dirname "$final")"
echo "VDMETA {\\"title\\":\\"Clip $id\\",\\"thumbnail\\":\\"\\",\\"filename\\":\\"$final\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"playlist_index\\":null}"
echo partial > "$final.part"
trap 'exit 143' TERM INT
n=\${VD_FAKE_STEPS:-28}
for ((i=1;i<=n;i++)); do sleep 0.25; echo "VDPROG|$((i*100/n)).0%|1.00MiB/s|00:0$(( (n-i)/4 ))"; done
mv "$final.part" "$final"
echo "VDFILE $final"
`)
  chmodSync(f, 0o755)
  return f
}
const logLines = (log) => { try { return readFileSync(log, 'utf8').split('\n').filter(Boolean) } catch { return [] } }
const typeGroup = (P) => P.locator('main [role=radiogroup][aria-label="Type"]')
const pills = (P) => P.locator('main [role=radiogroup][aria-label="Quality"] [role=radio]')

test('8c. preview: title, length and sizes show before download, and Download does not probe again', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-prev-'))
  const log = join(dir, 'log.txt')
  const x = await launchExtra({ env: { VD_YTDLP: makeToolkit(dir), VD_FAKE_LOG: log, VD_FAKE_STEPS: '40' } })
  const P = x.p
  assert.equal(await P.locator('.preview').count(), 0, 'no preview for an empty field')
  await P.fill('input[aria-label="Video link"]', 'hello world')
  await P.waitForTimeout(700)
  assert.equal(await P.locator('.preview').count(), 0, 'no preview for text that is not a link')
  await P.fill('input[aria-label="Video link"]', ZOO)
  assert.equal(await P.locator('.preview').count(), 0, 'nothing happens before the 400 ms pause')
  await P.locator('.preview[aria-busy=true]').waitFor({ timeout: 5000 })
  await P.waitForTimeout(350)
  const skel = await P.locator('.preview').boundingBox()
  await assertLayout('preview loading', P)
  await shot2('preview-loading.png', P)
  await P.locator('.preview .pv-title:has-text("Me at the zoo")').waitFor({ timeout: 120000 })
  await P.waitForTimeout(400)
  const done = await P.locator('.preview').boundingBox()
  assert.equal(Math.round(done.height), Math.round(skel.height), 'skeleton and result have the same size')
  assert.equal(Math.round(done.width), Math.round(skel.width))
  assert.match(await P.locator('.preview .pv-len').innerText(), /^0:19$/)
  assert.match(await P.locator('.preview .badge').innerText(), /youtube/i)
  await P.locator('.preview .thumb img').waitFor({ timeout: 30000 })
  const notes = await P.locator('main [aria-label="Quality"] .sz').allInnerTexts()
  console.log('  sizes on pills:', notes.join(' | '))
  assert.ok(notes.length >= 1 && notes.every((t) => /· \d+(\.\d)? (KB|MB|GB)$/.test(t.trim())), `size notes: ${notes}`)
  assert.ok(!notes.some((t) => /iB/.test(t)))
  await assertLayout('preview loaded', P)
  await shot2('preview-loaded.png', P)
  // Download uses the result of the preview.
  await P.click('button.go')
  await P.locator('.card').last().waitFor()
  await P.waitForSelector('.card.running', { timeout: 60000 })
  assert.equal(logLines(log).filter((l) => l.startsWith('PROBE')).length, 1, `probes: ${logLines(log)}`)
  assert.ok(logLines(log).some((l) => l.startsWith('DL ')), 'the download started')
  assert.equal(await P.inputValue('input[aria-label="Video link"]'), '')
  await P.locator('.preview').waitFor({ state: 'detached', timeout: 3000 })
  await P.locator('.card').last().locator('button[aria-label="Cancel download"]').click()
  // Clearing the field removes the preview; a changed link cancels the running probe.
  await P.fill('input[aria-label="Video link"]', BBB)
  await P.locator('.preview[aria-busy=true]').waitFor({ timeout: 5000 })
  await P.fill('input[aria-label="Video link"]', '')
  await P.locator('.preview').waitFor({ state: 'detached', timeout: 3000 })
  await P.waitForTimeout(600)
  assert.equal(await P.locator('.preview').count(), 0)
  await x.close()
})

test('8d. preview of a bad link shows the friendly message', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-prev-'))
  const x = await launchExtra({ env: { VD_YTDLP: makeFake(dir), VD_FAKE_LOG: join(dir, 'log.txt'), VD_FAKE_MODE: 'cookies' } })
  const P = x.p
  await P.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=zzz')
  await P.locator('.preview.error .error-text').waitFor({ timeout: 20000 })
  const m = await P.locator('.preview.error .error-text').innerText()
  assert.ok(m.length > 5 && m.length < 160 && !/ERROR|Traceback|Errno/.test(m), m)
  assert.equal((await P.locator('.preview').boundingBox()).height, 84)
  await x.close()
})

test('8e. Video / Audio switch changes the pills and the saved options', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-prev-'))
  const log = join(dir, 'log.txt')
  const x = await launchExtra({ settings: { options: { quality: '1080' } }, env: { VD_YTDLP: makeToolkit(dir), VD_FAKE_LOG: log, VD_FAKE_CANNED: '1' } })
  const P = x.p
  const saved = () => settingsFile(x.ud).options
  assert.deepEqual(await typeGroup(P).locator('[role=radio]').allInnerTexts(), ['Video', 'Audio'])
  assert.equal(await typeGroup(P).locator('[aria-checked=true]').innerText(), 'Video')
  assert.deepEqual(await pills(P).allInnerTexts(), ['Best', '4K', '1080p', '720p', 'Old TV'])
  await P.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=aaa')
  await P.locator('.preview .pv-title:has-text("Clip aaa")').waitFor({ timeout: 20000 })
  assert.equal(await P.locator('.preview .pv-len').innerText(), '4:12')
  assert.deepEqual(await pills(P).allInnerTexts(), ['Best · 904 MB', '4K · 904 MB', '1080p · 84 MB', '720p · 44 MB', 'Old TV'])
  await assertLayout('video pills with sizes', P)
  await typeGroup(P).getByRole('radio', { name: 'Audio', exact: true }).click()
  await P.locator('main [aria-label="Audio format"]').waitFor()
  assert.equal(await P.locator('main [aria-label="Quality"]').count(), 0)
  assert.deepEqual(await P.locator('main [aria-label="Audio format"] [role=radio]').allInnerTexts(), ['MP3', 'M4A', 'FLAC'])
  await P.locator('main [aria-label="Audio format"]').getByRole('radio', { name: 'FLAC', exact: true }).click()
  await P.waitForTimeout(500)
  assert.equal(saved().quality, 'audio'); assert.equal(saved().audioFormat, 'flac')
  assert.match(await P.locator('.preview .pv-len').innerText(), /4:12 · 4\.0 MB audio/)
  await assertLayout('audio mode', P)
  await shot2('audio-mode.png', P)
  // Settings shows the same state and writes to it.
  await P.click('button[aria-label="Settings"]'); await P.locator('.panel').waitFor(); await P.waitForTimeout(450)
  assert.equal(await sGroup('Type', P).locator('[aria-checked=true]').innerText(), 'Audio')
  assert.equal(await sGroup('Audio format', P).locator('[aria-checked=true]').innerText(), 'FLAC')
  await sGroup('Type', P).getByRole('radio', { name: 'Video', exact: true }).click()
  await P.waitForTimeout(400)
  assert.equal(await sGroup('Quality', P).locator('[aria-checked=true]').innerText(), '1080p', 'the video quality from before comes back')
  await sGroup('Quality', P).getByRole('radio', { name: '720p', exact: true }).click()
  await P.click('.panel .back'); await P.locator('.panel').waitFor({ state: 'detached' })
  assert.equal(await typeGroup(P).locator('[aria-checked=true]').innerText(), 'Video')
  assert.equal(await P.locator('main [aria-label="Quality"] [aria-checked=true]').innerText().then((t) => t.split(' ')[0]), '720p')
  await P.waitForTimeout(400)
  assert.equal(saved().quality, '720'); assert.equal(saved().audioFormat, 'flac')
  // Audio mode downloads audio.
  await typeGroup(P).getByRole('radio', { name: 'Audio', exact: true }).click()
  await P.click('button.go')
  await P.waitForSelector('.card.running', { timeout: 30000 })
  const args = await x.a.evaluate(() => globalThis.__vdLastArgs)
  assert.ok(args.includes('-x') && args[args.indexOf('--audio-format') + 1] === 'flac', args.join(' '))
  await x.close()
  // An old settings file with quality "audio" opens in Audio mode.
  const y = await launchExtra({ settings: { quality: 'audio' } })
  assert.equal(await typeGroup(y.p).locator('[aria-checked=true]').innerText(), 'Audio')
  assert.equal(await y.p.locator('main [aria-label="Audio format"]').count(), 1)
  await y.close()
})

test('8f. reorder waiting downloads by drag and by keyboard', { timeout: 180000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-order-'))
  const log = join(dir, 'log.txt')
  const x = await launchExtra({ settings: { maxParallel: 1 }, env: { VD_YTDLP: makeToolkit(dir), VD_FAKE_LOG: log, VD_FAKE_CANNED: '1', VD_FAKE_STEPS: '48' } })
  const P = x.p
  const link = (id) => `https://www.youtube.com/watch?v=${id}`
  for (const id of ['aaa', 'bbb', 'ccc', 'ddd']) {
    await P.fill('input[aria-label="Video link"]', link(id)); await P.click('button.go')
    await P.locator(`.card:has(.title:text-is("Clip ${id}"))`).waitFor({ timeout: 20000 })
  }
  const card = (id) => P.locator(`.card:has(.title:text-is("Clip ${id}"))`)
  const titles = () => P.locator('.card .title').allInnerTexts().then((l) => l.map((t) => t.replace('Clip ', '')))
  const status = (id) => card(id).locator('.meta').first().innerText()
  await P.waitForSelector('.card.running')
  await P.waitForTimeout(900)
  // The rolling percent number is clipped to its own box, and speeds use plain units.
  const pc = await P.locator('.card.running .percent').evaluate((e) => { const c = getComputedStyle(e); return [c.display, c.overflow, c.height, c.fontVariantNumeric] })
  assert.ok(/flex/.test(pc[0]), `display ${pc[0]}`); assert.deepEqual(pc.slice(1), ['hidden', '16px', 'tabular-nums'])
  assert.match(await P.locator('.card.running .meta').first().innerText(), /1\.0 MB\/s/)
  // Oldest on top, new cards at the bottom (and scrolled into view). The first one runs, the others wait in line, top first.
  assert.deepEqual(await titles(), ['aaa', 'bbb', 'ccc', 'ddd'])
  assert.deepEqual(await P.locator('.card').evaluateAll((l) => l.map((e) => e.className.includes('movable'))), [false, true, true, true], 'only waiting cards can move')
  assert.equal(await card('aaa').locator('.grip').count(), 0, 'a running card has no handle')
  assert.equal(await status('bbb'), 'Waiting · Next'); assert.equal(await status('ccc'), 'Waiting · 2nd in line'); assert.equal(await status('ddd'), 'Waiting · 3rd in line')
  const lastBox = await card('ddd').boundingBox(), win = await P.evaluate(() => window.innerHeight)
  assert.ok(lastBox.y + lastBox.height <= win + 1, 'the newest card is scrolled into view')
  await shot2('waiting-in-line.png', P)
  // Drag: take bbb below ccc.
  await card('bbb').hover()
  const g = await card('bbb').locator('.grip').boundingBox()
  assert.ok(g, 'handle shows on hover')
  const cb = await card('ccc').boundingBox()
  const gx = g.x + g.width / 2, gy = g.y + g.height / 2
  await P.mouse.move(gx, gy); await P.mouse.down()
  for (let i = 1; i <= 10; i++) { await P.mouse.move(gx, gy + (cb.height + 14) * i / 10); await P.waitForTimeout(30) }
  await P.waitForTimeout(350)
  await shot2('reorder-drag.png', P)
  await assertLayout('during a drag', P)
  await P.mouse.up()
  await P.waitForTimeout(600)
  assert.deepEqual(await titles(), ['aaa', 'ccc', 'bbb', 'ddd'], 'drag moved bbb below ccc')
  assert.equal(await status('ccc'), 'Waiting · Next'); assert.equal(await status('bbb'), 'Waiting · 2nd in line')
  assert.match(await P.locator('main [aria-live=polite]').innerText(), /^Moved down\. 2nd in line\.$/)
  await shot2('reordered.png', P)
  // Keyboard: Alt+Up on ddd moves it up one place (it starts sooner); the announcement says where it is.
  await card('ddd').focus()
  await P.keyboard.press('Alt+ArrowUp')
  await P.waitForTimeout(500)
  assert.deepEqual(await titles(), ['aaa', 'ccc', 'ddd', 'bbb'])
  assert.equal(await P.evaluate(() => document.activeElement?.getAttribute('data-card') !== null && document.activeElement.querySelector('.title').textContent), 'Clip ddd', 'focus stays on the moved card')
  assert.equal(await P.locator('main [aria-live=polite]').innerText(), 'Moved up. 2nd in line.')
  await P.keyboard.press('Alt+ArrowUp')
  await P.waitForTimeout(400)
  assert.deepEqual(await titles(), ['aaa', 'ddd', 'ccc', 'bbb'])
  assert.equal(await P.locator('main [aria-live=polite]').innerText(), 'Moved up. Starts next.')
  await P.keyboard.press('Alt+ArrowUp')
  assert.match(await P.locator('main [aria-live=polite]').innerText(), /Already first in line/)
  await P.keyboard.press('Alt+ArrowDown')
  await P.waitForTimeout(400)
  assert.deepEqual(await titles(), ['aaa', 'ccc', 'ddd', 'bbb'])
  assert.equal(await P.locator('main [aria-live=polite]').innerText(), 'Moved down. 2nd in line.')
  // The first waiting card (ccc) starts as soon as aaa is done.
  await P.waitForFunction(() => document.querySelectorAll('.card.running').length === 1 && !/aaa/.test(document.querySelector('.card.running .title')?.textContent || ''), null, { timeout: 90000 })
  const dl = logLines(log).filter((l) => l.startsWith('DL ')).map((l) => l.slice(-3))
  assert.deepEqual(dl.slice(0, 2), ['aaa', 'ccc'], `start order: ${dl}`)
  await x.close()
})

test('8g. pills the video cannot fill are dimmed and show no size', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-prev-'))
  const x = await launchExtra({ env: { VD_YTDLP: makeToolkit(dir), VD_FAKE_LOG: join(dir, 'log.txt'), VD_FAKE_CANNED: '1' } })
  const P = x.p
  await P.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=low')
  await P.locator('.preview .pv-title:has-text("Clip low")').waitFor({ timeout: 20000 })
  await P.waitForTimeout(300)
  assert.deepEqual(await pills(P).allInnerTexts(), ['Best · 9.0 MB', '4K', '1080p', '720p', 'Old TV'])
  assert.deepEqual(await pills(P).evaluateAll((l) => l.map((e) => e.classList.contains('dim'))), [false, true, true, true, false])
  assert.equal(await pills(P).nth(2).getAttribute('title'), 'This video has no 1080p. You get the best available.')
  assert.equal(await pills(P).nth(2).getAttribute('aria-description'), 'This video has no 1080p. You get the best available.')
  assert.ok(Number(await pills(P).nth(2).locator('.lbl').evaluate((e) => getComputedStyle(e).opacity)) < 0.6, 'dimmed')
  await assertLayout('dimmed pills', P)
  await shot2('dimmed-pills.png', P)
  await pills(P).nth(2).click()
  assert.equal(await pills(P).nth(2).getAttribute('aria-checked'), 'true', 'a dimmed pill can still be chosen')
  await x.close()
})

test('9. audio as M4A', { timeout: 180000 }, async () => {
  cleanFolder()
  await configure({ quality: 'Audio', af: 'M4A' })
  await submit(ZOO)
  const card = page.locator('.card').last()
  await waitCard(card)
  const m4a = files().filter((f) => f.endsWith('.m4a'))
  assert.equal(m4a.length, 1, `files: ${files()}`)
  assert.equal(files().length, 1)
  const d = duration(m4a[0]); assert.ok(d > 17 && d < 21, `duration ${d}`)
  assert.match(streams(m4a[0]), /aac/)
})

test('10. cut 0:05 to 0:10 is about 5 seconds', { timeout: 180000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p', from: '0:05', to: '0:10' })
  await openSettings(); assert.equal(await page.inputValue('.panel input[aria-label="From"]'), '0:05'); await closeSettings()
  await submit(ZOO)
  const card = page.locator('.card').last()
  await waitCard(card)
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `files: ${files()}`)
  const d = duration(mp4[0]); console.log('  cut duration', d)
  assert.ok(d > 4 && d < 6.5, `duration ${d}`)
})

let SUBJ
test('11. subtitles inside the video, with cover and details', { timeout: 180000 }, async () => {
  SUBJ = pickSubs()
  cleanFolder()
  await configure({ quality: '720p', subs: 'Put inside video', lang: 'en', extras: true, ...SUBJ.cut })
  await submit(SUBJ.url)
  const card = page.locator('.card').last()
  await waitCard(card)
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `files: ${files()}`)
  assert.equal(files().filter((f) => /\.(vtt|srt)$/.test(f)).length, 0, 'no loose subtitle file')
  const s = streams(mp4[0]); console.log('  streams', s.replace(/\s+/g, ''))
  assert.match(s, /"codec_type": "subtitle"/)
  assert.match(s, /"attached_pic": 1/, 'cover embedded')
})

test('11b. subtitles as a file', { timeout: 180000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p', subs: 'Save as file', lang: 'en', from: '0:00', to: '0:05' })
  await submit(SUBJ.url)
  await waitCard(page.locator('.card').last())
  assert.ok(files().some((f) => f.endsWith('.mp4')), `files: ${files()}`)
  assert.ok(files().some((f) => /\.en\.srt$/.test(f)), `files: ${files()}`)
})

test('12. pause then resume finishes a longer download', { timeout: 420000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p', from: '0:00', to: '1:00' })
  await submit(BBB)
  const card = page.locator('.card').last()
  await page.waitForSelector('.card.running', { timeout: 120000 })
  await page.waitForTimeout(3000)
  await card.locator('button[aria-label="Pause"]').click()
  await page.waitForSelector('.card.paused', { timeout: 20000 })
  await page.waitForTimeout(500)
  assert.match(await card.innerText(), /Paused/)
  assert.equal(await card.locator('button[aria-label="Resume"]').count(), 1)
  await shot1('paused-card.png')
  await page.waitForTimeout(1500)
  assert.ok(await card.evaluate((el) => el.classList.contains('paused')), 'stays paused')
  await card.locator('button[aria-label="Resume"]').click()
  await waitCard(card, 300000)
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `files: ${files()}`)
  const d = duration(mp4[0]); console.log('  resumed duration', d)
  assert.ok(d > 55 && d < 66, `duration ${d}`)
  assert.equal(files().filter((f) => /\.(part|ytdl)$/.test(f)).length, 0)
})

test('12b. pause keeps the partial file, resume continues a full 720p download', { timeout: 420000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p' })
  await submit(BBB)
  const card = page.locator('.card').last()
  await page.waitForFunction(() => (parseInt(document.querySelector('.card .percent')?.textContent || '0') || 0) >= 3, null, { timeout: 120000 })
  await card.locator('button[aria-label="Pause"]').click()
  await page.waitForSelector('.card.paused', { timeout: 20000 })
  await page.waitForTimeout(800)
  const partial = files().filter((f) => /\.(part|ytdl)$/.test(f))
  console.log('  partial files kept:', partial.join(' | '))
  assert.ok(partial.length >= 1, `partials: ${files()}`)
  const pausedPct = parseInt(await card.locator('.percent').innerText()) || 0
  await card.locator('button[aria-label="Resume"]').click()
  await waitCard(card, 300000)
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `files: ${files()}`)
  const d = duration(mp4[0]); console.log('  full duration', d, 'paused at', pausedPct)
  assert.ok(d > 600 && d < 660, `duration ${d}`)
  assert.equal(files().filter((f) => /\.(part|ytdl)$/.test(f)).length, 0)
})

test('13. queue: 4 downloads with max 3, one waits then finishes', { timeout: 420000 }, async (t) => {
  cleanFolder()
  await page.locator('.list-head button').click().catch(() => {})
  await configure({ quality: '720p' })
  // Slow downloads, so the first three still run when the fourth is added, on any network.
  await page.evaluate(() => window.api.setSettings({ speedLimit: 1 }))
  t.after(() => page.evaluate(() => window.api.setSettings({ speedLimit: 0 })))
  const urls = [BBB, 'https://www.youtube.com/watch?v=9bZkp7q19f0', 'https://archive.org/details/BigBuckBunny_124', ZOO]
  for (const u of urls) {
    await submit(u)
    await page.waitForFunction(() => !document.querySelector('.card.probing'), null, { timeout: 90000 })
  }
  await page.waitForSelector('.card.waiting', { timeout: 30000 })
  assert.equal(await page.locator('.card.waiting').count(), 1)
  assert.equal(await page.locator('.card.running').count(), 3)
  const waiting = page.locator('.card.waiting')
  assert.match(await waiting.innerText(), /Waiting/)
  await shot1('waiting-card.png')
  await page.locator('.card.running').first().locator('button[aria-label="Cancel download"]').click()
  // the waiting one (the zoo video, last in) starts and finishes
  const zoo = page.locator('.card:has-text("Me at the zoo")')
  await waitCard(zoo, 200000)
  assert.ok(files().some((f) => /Me at the zoo.*\.mp4$/.test(f)))
  for (const b of await page.locator('.card.running button[aria-label="Cancel download"]').all()) await b.click().catch(() => {})
  await page.waitForFunction(() => !document.querySelector('.card.running'), null, { timeout: 30000 })
  // clear finished
  assert.ok(await page.locator('.list-head button:has-text("Clear finished")').count() === 1)
  await page.click('.list-head button')
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 0)
  assert.equal(await page.locator('.list-head').count(), 0)
})

test('14. other site shows a site badge', { timeout: 240000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p', from: '0:00', to: '0:10' })
  await submit(OTHER)
  const card = page.locator('.card').last()
  await waitCard(card, 200000)
  const b = await card.locator('.badge').innerText()
  console.log('  badge:', b)
  assert.match(b, /dailymotion/i)
  const mp4 = files().filter((f) => f.endsWith('.mp4'))
  assert.equal(mp4.length, 1, `files: ${files()}`)
  const d = duration(mp4[0]); assert.ok(d > 8 && d < 12.5, `duration ${d}`)
  await page.click('.list-head button')
})

test('15. options remembered after restart; window size', async () => {
  await configure({ quality: 'Audio', af: 'FLAC', subs: 'Save as file', lang: 'all', extras: true, sponsor: true, from: '0:01', to: '0:02' })
  await page.waitForTimeout(300)
  await app.close()
  await launch()
  await openSettings()
  assert.equal(await group('Type').locator('[aria-checked=true]').innerText(), 'Audio')
  assert.equal(await group('Audio format').locator('[aria-checked=true]').innerText(), 'FLAC')
  assert.equal(await group('Subtitles').locator('[aria-checked=true]').innerText(), 'Save as file')
  assert.equal(await page.inputValue('#s-sublang'), 'all')
  assert.equal(await page.locator('.panel [role=switch]:has-text("Add cover")').getAttribute('aria-checked'), 'true')
  assert.equal(await page.locator('.panel [role=switch]:has-text("sponsor")').getAttribute('aria-checked'), 'true')
  assert.equal(await page.inputValue('.panel input[aria-label="From"]'), '0:01')
  await closeSettings()
  const b = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { size: w.getSize(), min: w.getMinimumSize(), resizable: w.isResizable() } })
  assert.deepEqual(b.size, [560, 720]); assert.deepEqual(b.min, [520, 640]); assert.equal(b.resizable, true)
})

// ---------------- part 2 features ----------------
const sGroup = (name, p = page) => p.locator(`.panel [role=radiogroup][aria-label="${name}"]`)
const stepper = (p = page) => p.locator('.panel [role=group][aria-label="Downloads at the same time"]')
const settingsFile = (ud = userData) => JSON.parse(readFileSync(join(ud, 'settings.json'), 'utf8'))
const cancelAllCards = async (p = page) => {
  for (const b of await p.locator('.card button[aria-label="Cancel download"]').all()) await b.click().catch(() => {})
  await p.waitForTimeout(800)
  if (await p.locator('.list-head button').count()) await p.click('.list-head button')
  await p.waitForFunction(() => document.querySelectorAll('.card').length === 0, null, { timeout: 15000 })
}
const backToMain = async () => { if (await page.locator('.panel').count()) await page.keyboard.press('Escape'); await page.locator('.nav [role=tab]:has-text("Downloads")').click(); await page.waitForSelector('.folder strong') }
const focusWindow = (p = page) => p.evaluate(() => window.dispatchEvent(new Event('focus')))

test('16. settings: open, close, values saved and kept after restart', async () => {
  await page.locator('.nav [role=tab]:has-text("Downloads")').click()
  assert.equal(await page.locator('.panel').count(), 0)
  await openSettings()
  const txt = await page.locator('.panel').innerText()
  for (const l of ['Save folder', 'Downloads at the same time', 'Speed limit', 'Default options', 'Browser sign-in', 'Catch copied links', 'Notify when done', 'Check for updates', 'Update automatically', 'Lets the app open private posts you can see in that browser.'])
    assert.ok(txt.includes(l), `settings text has "${l}"`)
  assert.equal(await page.locator('.panel .s-path').innerText(), SAVE)
  assert.match(await page.locator('#s-tool').innerText(), /^yt-dlp \d{4}\.\d\d\.\d\d/)
  assert.equal(await stepper().locator('.stepper-v').innerText(), '3')
  assert.deepEqual(await sGroup('Speed limit').locator('[role=radio]').allInnerTexts(), ['Off', '1', '5', '10', '50'])
  assert.deepEqual(await sGroup('Browser sign-in').locator('[role=radio]').allInnerTexts(), ['Off', 'Safari', 'Chrome', 'Firefox', 'Brave', 'Edge'])
  assert.equal(await sGroup('Browser sign-in').locator('[aria-checked=true]').innerText(), 'Off')
  assert.equal(await sGroup('Catch copied links').locator('[aria-checked=true]').innerText(), 'Off')
  assert.equal(await page.locator('.panel [role=switch]:has-text("Update automatically")').getAttribute('aria-checked'), 'true')
  assert.equal(await page.locator('.panel [role=switch]:has-text("Notify when done")').getAttribute('aria-checked'), 'true', 'notify is on by default')
  await assertLayout('settings panel')
  await shot2('settings.png')
  // close with Back, Escape and Cmd+comma
  await closeSettings()
  await page.keyboard.press('Meta+,'); await page.locator('.panel').waitFor()
  await page.keyboard.press('Meta+,'); await page.locator('.panel').waitFor({ state: 'detached' })
  await openSettings(); await page.keyboard.press('Escape'); await page.locator('.panel').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.folder strong').innerText(), 'downloads', 'short folder line stays on the main screen')
  // change values
  await openSettings()
  await stepper().locator('button[aria-label="Fewer"]').click()
  await sGroup('Speed limit').getByRole('radio', { name: '5', exact: true }).click()
  await sGroup('Browser sign-in').getByRole('radio', { name: 'Chrome', exact: true }).click()
  await sGroup('Catch copied links').getByRole('radio', { name: 'On', exact: true }).click()
  await page.locator('.panel [role=switch]:has-text("Update automatically")').click()
  await page.locator('.panel [role=switch]:has-text("Notify when done")').click()
  // default options share state with the main screen
  await sGroup('Type').getByRole('radio', { name: 'Video', exact: true }).click()
  await sGroup('Quality').getByRole('radio', { name: '1080p', exact: true }).click()
  await page.waitForTimeout(400)
  let st = settingsFile()
  assert.equal(st.maxParallel, 2); assert.equal(st.speedLimit, 5); assert.equal(st.browser, 'chrome'); assert.equal(st.catchLinks, true); assert.equal(st.autoUpdate, false); assert.equal(st.notify, false); assert.equal(st.options.quality, '1080')
  await closeSettings()
  assert.equal(await page.locator('main [role=radiogroup][aria-label="Quality"] [aria-checked=true]').innerText(), '1080p', 'main screen shows the same default')
  await app.close(); await launch()
  await openSettings()
  assert.equal(await stepper().locator('.stepper-v').innerText(), '2')
  assert.equal(await sGroup('Speed limit').locator('[aria-checked=true]').innerText(), '5')
  assert.equal(await sGroup('Browser sign-in').locator('[aria-checked=true]').innerText(), 'Chrome')
  assert.equal(await sGroup('Catch copied links').locator('[aria-checked=true]').innerText(), 'On')
  assert.equal(await page.locator('.panel [role=switch]:has-text("Update automatically")').getAttribute('aria-checked'), 'false')
  assert.equal(await page.locator('.panel [role=switch]:has-text("Notify when done")').getAttribute('aria-checked'), 'false', 'notify off is kept after restart')
  assert.equal(await sGroup('Quality').locator('[aria-checked=true]').innerText(), '1080p')
  // stepper limits
  for (let i = 0; i < 6; i++) await stepper().locator('button[aria-label="More"]').click({ force: true }).catch(() => {})
  assert.equal(await stepper().locator('.stepper-v').innerText(), '5')
  assert.equal(await stepper().locator('button[aria-label="More"]').isDisabled(), true)
  for (let i = 0; i < 6; i++) await stepper().locator('button[aria-label="Fewer"]').click({ force: true }).catch(() => {})
  assert.equal(await stepper().locator('.stepper-v').innerText(), '1')
  // back to normal for the next tests (the browser stays Off: tests never read real cookies)
  await stepper().locator('button[aria-label="More"]').click(); await stepper().locator('button[aria-label="More"]').click()
  await sGroup('Speed limit').getByRole('radio', { name: 'Off', exact: true }).click()
  await sGroup('Browser sign-in').getByRole('radio', { name: 'Off', exact: true }).click()
  await sGroup('Catch copied links').getByRole('radio', { name: 'Off', exact: true }).click()
  await page.locator('.panel [role=switch]:has-text("Update automatically")').click()
  await page.locator('.panel [role=switch]:has-text("Notify when done")').click()
  await sGroup('Quality').getByRole('radio', { name: '720p', exact: true }).click()
  await page.waitForTimeout(400)
  st = settingsFile()
  assert.equal(st.maxParallel, 3); assert.equal(st.speedLimit, 0); assert.equal(st.browser, 'off'); assert.equal(st.catchLinks, false); assert.equal(st.autoUpdate, true); assert.equal(st.notify, true)
  await closeSettings()
})

test('17. speed limit 1 MB/s is passed on and holds the speed down', { timeout: 240000 }, async () => {
  cleanFolder()
  await configure({ quality: '720p' })
  await openSettings(); await sGroup('Speed limit').getByRole('radio', { name: '1', exact: true }).click(); await closeSettings()
  await submit(BBB)
  const card = page.locator('.card').last()
  await page.waitForSelector('.card.running', { timeout: 120000 })
  await page.waitForFunction(() => /\/s/.test(document.querySelector('.card .meta')?.textContent || ''), null, { timeout: 90000 })
  const args = await app.evaluate(() => globalThis.__vdLastArgs)
  assert.equal(args[args.indexOf('--limit-rate') + 1], '1M', `args: ${args.join(' ')}`)
  const speeds = []
  for (let i = 0; i < 10; i++) {
    const t = await card.locator('.meta').first().innerText().catch(() => '')
    const m = /([\d.]+) (KB|MB)\/s/.exec(t)
    if (m) speeds.push(parseFloat(m[1]) * (m[2] === 'MB' ? 1000 : 1))
    await page.waitForTimeout(700)
  }
  console.log('  speeds KB/s:', speeds.map((x) => Math.round(x)).join(' '))
  assert.ok(speeds.length >= 4, `speed samples: ${speeds.length}`)
  assert.ok(Math.max(...speeds) <= 1.3 * 1000, `max speed ${Math.max(...speeds)} KB/s is over the 1 MB/s limit`)
  await card.locator('button[aria-label="Cancel download"]').click()
  await card.locator('text=Cancelled').waitFor({ timeout: 15000 })
  await openSettings(); await sGroup('Speed limit').getByRole('radio', { name: 'Off', exact: true }).click(); await closeSettings()
  await page.click('.list-head button')
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 0)
})

test('18. browser sign-in: the argument is added and cookie failures give a plain message (fake tool, no real cookies)', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const fake = makeFake(dir), log = join(dir, 'log.txt')
  writeFileSync(log, '')
  const x = await launchExtra({ settings: { browser: 'safari' }, env: { VD_YTDLP: fake, VD_FAKE_LOG: log, VD_FAKE_MODE: 'cookies' } })
  try {
    await x.a.evaluate(({ shell }) => { globalThis.__opened = []; shell.openExternal = async (u) => { globalThis.__opened.push(u) } })
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
    const card = x.p.locator('.card').last()
    await card.locator('.error-text').waitFor({ timeout: 30000 })
    const msg = await card.locator('.error-text').innerText()
    console.log('  message:', msg)
    assert.match(msg, /^Safari needs Full Disk Access\. Open System Settings, Privacy and Security, Full Disk Access, and turn on Haho Video Downloader\./)
    assert.ok(!/ERROR|Traceback|\/Users/.test(msg))
    assert.ok(readFileSync(log, 'utf8').includes('--cookies-from-browser safari'), `fake tool args: ${readFileSync(log, 'utf8')}`)
    await card.locator('button:has-text("Open Full Disk Access")').click()
    assert.deepEqual(await x.a.evaluate(() => globalThis.__opened), ['x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'])
    // turn sign-in off in Settings: the argument is gone
    await x.p.click('button[aria-label="Settings"]'); await x.p.locator('.panel').waitFor()
    await x.p.locator('.panel [role=radiogroup][aria-label="Browser sign-in"]').getByRole('radio', { name: 'Off', exact: true }).click()
    await x.p.click('.panel .back'); await x.p.locator('.panel').waitFor({ state: 'detached' })
    writeFileSync(log, '')
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
    await x.p.waitForFunction(() => document.querySelectorAll('.card').length >= 2)
    await x.p.waitForTimeout(1500)
    assert.ok(!readFileSync(log, 'utf8').includes('--cookies-from-browser'), 'no sign-in argument when Off')
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('18b. a failed download is stored in the history with its message', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const fake = makeFake(dir), log = join(dir, 'log.txt')
  writeFileSync(log, '')
  const x = await launchExtra({ env: { VD_YTDLP: fake, VD_FAKE_LOG: log, VD_FAKE_MODE: 'fail' } })
  try {
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
    const card = x.p.locator('.card').last()
    await card.locator('.error-text').waitFor({ timeout: 30000 })
    assert.equal(await card.locator('.error-text').innerText(), 'This video is not available anymore.')
    await x.p.waitForTimeout(500)
    const h = JSON.parse(readFileSync(join(x.ud, 'history.json'), 'utf8'))
    assert.equal(h.length, 1); assert.equal(h[0].status, 'error'); assert.equal(h[0].message, 'This video is not available anymore.'); assert.equal(h[0].url, ZOO)
    await x.p.click('.nav [role=tab]:has-text("History")')
    await x.p.locator('.hrow.error').waitFor()
    assert.match(await x.p.locator('.hrow.error').innerText(), /not available anymore/)
    assert.equal(await x.p.locator('.hrow.error button[data-tip="Show in Finder"]').count(), 0, 'no Finder button for a failed download')
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('19. upcoming stream: Starts later, Wait and record; from start; update waits for downloads', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const fake = makeFake(dir), log = join(dir, 'log.txt')
  writeFileSync(log, '')
  const x = await launchExtra({ settings: { options: { liveFromStart: true } }, env: { VD_YTDLP: fake, VD_FAKE_LOG: log, VD_FAKE_MODE: 'upcoming' } })
  try {
    await x.p.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=upcomingtest'); await x.p.click('button.go')
    const card = x.p.locator('.card.upcoming')
    await card.waitFor({ timeout: 30000 })
    assert.match(await card.innerText(), /Starts later/)
    assert.match(await card.innerText(), /Big show later/)
    assert.ok(!readFileSync(log, 'utf8').split('\n').some((l) => !l.includes(' -J ') && l.trim()), 'nothing downloaded before the user decides')
    await card.locator('button:has-text("Wait and record")').click()
    await x.p.waitForSelector('.card.running', { timeout: 30000 })
    await x.p.waitForTimeout(500)
    const lines = readFileSync(log, 'utf8').split('\n').filter((l) => l.trim() && !l.includes(' -J '))
    assert.equal(lines.length, 1, `download calls: ${lines.length}`)
    assert.ok(lines[0].includes('--wait-for-video 60'), lines[0]); assert.ok(lines[0].includes('--live-from-start'), lines[0])
    await x.p.locator('.card .live-badge').waitFor()
    assert.match(await x.p.locator('.card').innerText(), /Waiting for the stream to start/)
    assert.equal(await x.p.locator('.card button:has-text("Stop recording")').count(), 1)
    // a check for updates while a download runs waits until it is idle
    await x.p.click('button[aria-label="Settings"]'); await x.p.locator('.panel').waitFor()
    await x.p.locator('.panel button:has-text("Check for updates")').click()
    await x.p.locator('.panel [role=status]:has-text("Waiting for downloads to finish")').waitFor({ timeout: 10000 })
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('20. history: rows, search, row actions, remove, clear with confirm', { timeout: 240000 }, async () => {
  await backToMain()
  cleanFolder()
  await configure({ quality: '720p' })
  await submit(ZOO)
  const card = page.locator('.card').last()
  await waitCard(card)
  const mp4 = files().find((f) => f.endsWith('.mp4'))
  await page.click('.list-head button')
  await page.click('.nav [role=tab]:has-text("History")')
  await page.locator('.hrow').first().waitFor()
  const hist = () => JSON.parse(readFileSync(join(userData, 'history.json'), 'utf8'))
  const h0 = hist()
  assert.ok(h0.length >= 1, `history entries: ${h0.length}`)
  assert.ok(h0.length <= 2000)
  const top = h0[0]
  assert.equal(top.status, 'done'); assert.match(top.title, /Me at the zoo/); assert.equal(top.url, ZOO); assert.match(top.site, /youtube/i); assert.equal(top.path, join(SAVE, mp4))
  assert.ok(top.size > 100000, `size ${top.size}`); assert.ok(top.date > Date.now() - 600000); assert.equal(top.quality, '720p MP4'); assert.ok(top.thumbnail.startsWith('http'))
  for (const e of h0) assert.ok(['done', 'error', 'cancelled'].includes(e.status))
  if (h0.length > 3) assert.ok(h0.some((e) => e.status === 'cancelled'), 'cancelled downloads are stored too')
  assert.equal(await page.locator('.hrow').count(), h0.length)
  const row = page.locator('.hrow').first()
  assert.match(await row.innerText(), /Me at the zoo/); assert.match(await row.locator('.badge').innerText(), /youtube/i)
  assert.match(await row.locator('.hmeta').innerText(), /MB|KB/)
  await row.locator('.thumb img').waitFor({ timeout: 20000 })
  await page.waitForTimeout(500)
  await assertLayout('history list')
  assert.ok(await longText('.hrow .title')); await assertLayout('history long title'); assert.ok(await ellipsized('.hrow .title'))
  await page.click('.nav [role=tab]:has-text("Downloads")'); await page.click('.nav [role=tab]:has-text("History")'); await page.locator('.hrow').first().waitFor(); await page.waitForTimeout(600)
  await shot2('history-rows.png')
  // search
  await page.fill('input[aria-label="Search history"]', 'zoo')
  await page.waitForTimeout(500)
  const n = await page.locator('.hrow').count()
  assert.ok(n >= 1 && n <= h0.length, `search results ${n} of ${h0.length}`)
  if (h0.length > 3) assert.ok(n < h0.length, 'search filters')
  for (const t of await page.locator('.hrow .title').allInnerTexts()) assert.ok(/zoo|W{50}/i.test(t))
  await shot2('history-search.png')
  await page.fill('input[aria-label="Search history"]', 'zzzzqqqq')
  await page.locator('.empty:has-text("No downloads match")').waitFor(); await page.waitForFunction(() => document.querySelectorAll('.hrow').length === 0)
  await page.fill('input[aria-label="Search history"]', 'YOUTUBE.COM'); await page.waitForTimeout(300)
  assert.ok(await page.locator('.hrow').count() >= 1, 'search by site')
  await page.fill('input[aria-label="Search history"]', 'watch?v=jNQXAC9IVRw'); await page.waitForTimeout(300)
  assert.ok(await page.locator('.hrow').count() >= 1, 'search by link')
  await page.fill('input[aria-label="Search history"]', '')
  await page.waitForFunction((c) => document.querySelectorAll('.hrow').length === c, h0.length)
  // show in Finder: enabled while the file exists
  const first = page.locator('.hrow').first()
  await app.evaluate(({ shell }) => { globalThis.__shown = []; shell.showItemInFolder = (p) => globalThis.__shown.push(p) })
  assert.equal(await first.locator('.hactions .off').count(), 0)
  assert.equal(await first.locator('button[data-tip="Show in Finder"]').count(), 1)
  await first.locator('button[data-tip="Show in Finder"]').click()
  assert.deepEqual(await app.evaluate(() => globalThis.__shown), [join(SAVE, mp4)])
  // copy link
  await first.locator('button[data-tip="Copy link"]').click()
  assert.equal(await app.evaluate(async ({ clipboard }) => clipboard.readText(), undefined), ZOO)
  // file gone
  rmSync(join(SAVE, mp4))
  await page.click('.nav [role=tab]:has-text("Downloads")'); await page.click('.nav [role=tab]:has-text("History")'); await page.locator('.hrow').first().waitFor()
  const gone = page.locator('.hrow.done:has(.gone)')
  assert.ok(await gone.count() >= 1, 'a deleted file shows a hint')
  assert.equal(await page.locator('.hrow').first().locator('.gone').count(), 1, 'deleted file is noticed')
  assert.equal(await gone.first().locator('.gone').innerText(), 'File moved or deleted')
  assert.equal(await gone.first().locator('.hactions .off button').getAttribute('data-tip'), 'File moved or deleted')
  await gone.first().locator('.hactions .off button').click()
  assert.equal((await app.evaluate(() => globalThis.__shown)).length, 1, 'no Finder call for a missing file')
  // download again
  await page.locator('.hrow').first().locator('button[data-tip="Download again"]').click()
  await page.locator('.nav [role=tab][aria-selected=true]:has-text("Downloads")').waitFor()
  await page.locator('.card').last().waitFor()
  await cancelAllCards()
  // remove one entry
  await page.click('.nav [role=tab]:has-text("History")'); await page.locator('.hrow').first().waitFor()
  const before = hist().length
  const firstId = hist()[0].id
  await page.locator('.hrow').first().locator('button[data-tip="Remove from history"]').click()
  await page.waitForFunction((c) => document.querySelectorAll('.hrow').length === c, before - 1)
  await page.waitForTimeout(300)
  assert.equal(hist().length, before - 1); assert.ok(!hist().some((e) => e.id === firstId))
  assert.deepEqual(readdirSync(userData).filter((f) => f.includes('history')), ['history.json'], 'no temp files left')
  // clear with an in-place confirm
  if (before > 1) {
    await page.click('.h-clear button:has-text("Clear history")')
    await page.locator('.confirm:has-text("Clear all?")').waitFor()
    assert.equal(await page.locator('.confirm button').allInnerTexts().then((a) => a.join()), 'Yes,No')
    await page.click('.confirm button:has-text("No")')
    assert.equal(await page.locator('.confirm').count(), 0); assert.equal(hist().length, before - 1)
    await page.click('.h-clear button:has-text("Clear history")'); await page.click('.confirm button:has-text("Yes")')
  }
  await page.locator('.empty:has-text("Your finished downloads show up here")').waitFor()
  assert.deepEqual(hist(), [])
  assert.equal(await page.locator('.h-clear').count(), 0)
  await page.click('.nav [role=tab]:has-text("Downloads")')
})

test('21. drag and drop: highlight, link, text, .webloc file, not a link', { timeout: 120000 }, async () => {
  await backToMain()
  const dispatch = (type, d) => page.evaluate(({ type, d }) => {
    const dt = new DataTransfer()
    if (d.uri) dt.setData('text/uri-list', d.uri)
    if (d.text) dt.setData('text/plain', d.text)
    if (d.file) dt.items.add(new File([d.file.body], d.file.name, { type: 'application/octet-stream' }))
    document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, { type, d })
  assert.equal(await page.locator('.drop-hl').count(), 0)
  await dispatch('dragenter', { uri: ZOO })
  await page.locator('.drop-hl').waitFor()
  assert.match(await page.locator('.drop-hl').innerText(), /Drop a link to download/)
  await page.waitForTimeout(400)
  await shot2('drop-highlight.png')
  await dispatch('dragleave', { uri: ZOO })
  await page.locator('.drop-hl').waitFor({ state: 'detached' })
  // link
  await dispatch('dragenter', { uri: ZOO }); await dispatch('drop', { uri: `# x\r\n${ZOO}` })
  await page.locator('.drop-hl').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
  assert.ok(await page.locator('.card').last().evaluate((c) => /probing|waiting|running/.test(c.className)), 'probe started')
  await cancelAllCards()
  // plain text
  await dispatch('drop', { text: BBB })
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
  await cancelAllCards()
  // .webloc file
  const webloc = `<?xml version="1.0"?><plist version="1.0"><dict><key>URL</key><string>${ZOO}</string></dict></plist>`
  await dispatch('drop', { file: { name: 'Zoo.webloc', body: webloc } })
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
  await cancelAllCards()
  // not a link: a hint, no card
  await dispatch('drop', { text: 'just some words' })
  await page.locator('.hint:has-text("not a web link")').waitFor()
  assert.equal(await page.locator('.card').count(), 0)
  await page.fill('input[aria-label="Video link"]', '')
})

test('22. copied link chip: only on focus, only when on, remembers dismissed links', { timeout: 120000 }, async () => {
  const A = 'https://www.youtube.com/watch?v=9bZkp7q19f0', B = 'https://archive.org/details/BigBuckBunny_124'
  const clip = (t) => app.evaluate(({ clipboard }, t) => clipboard.writeText(t), t)
  await backToMain()
  // off: nothing
  await clip(A); await focusWindow(); await page.waitForTimeout(700)
  assert.equal(await page.locator('.chip').count(), 0, 'no chip while the setting is off')
  await openSettings(); await sGroup('Catch copied links').getByRole('radio', { name: 'On', exact: true }).click(); await closeSettings()
  // on, but nothing happens without a focus event (the clipboard is not read in the background)
  await page.waitForTimeout(1200)
  assert.equal(await page.locator('.chip').count(), 0, 'no chip without focus')
  await focusWindow()
  await page.locator('.chip').waitFor()
  assert.match(await page.locator('.chip').innerText(), /Download copied link\?/); assert.match(await page.locator('.chip').innerText(), /youtube\.com/)
  assert.deepEqual(await page.locator('.chip button').allInnerTexts(), ['Download', 'Dismiss'])
  await page.waitForTimeout(500)
  await assertLayout('chip')
  await shot2('copied-link-chip.png')
  await page.click('.chip button:has-text("Dismiss")')
  await page.locator('.chip').waitFor({ state: 'detached' })
  await focusWindow(); await page.waitForTimeout(700)
  assert.equal(await page.locator('.chip').count(), 0, 'a dismissed link is not offered again')
  // a new link
  await clip(B); await focusWindow()
  await page.locator('.chip').waitFor()
  assert.match(await page.locator('.chip').innerText(), /archive\.org/)
  const cards = await page.locator('.card').count()
  await page.click('.chip button:has-text("Download")')
  await page.locator('.chip').waitFor({ state: 'detached' })
  await page.waitForFunction((n) => document.querySelectorAll('.card').length === n + 1, cards)
  await cancelAllCards()
  await focusWindow(); await page.waitForTimeout(700)
  assert.equal(await page.locator('.chip').count(), 0, 'a link that was taken is not offered again')
  // text that is not a link, and a link already in the field
  await clip('hello there'); await focusWindow(); await page.waitForTimeout(500)
  assert.equal(await page.locator('.chip').count(), 0)
  const C = 'https://vimeo.com/76979871'
  await clip(C); await page.fill('input[aria-label="Video link"]', C); await focusWindow(); await page.waitForTimeout(500)
  assert.equal(await page.locator('.chip').count(), 0, 'link already typed in the field')
  await page.fill('input[aria-label="Video link"]', '')
  await openSettings(); await sGroup('Catch copied links').getByRole('radio', { name: 'Off', exact: true }).click(); await closeSettings()
})

test('23. keyboard: Cmd+V pastes into the field, Cmd+Enter downloads', { timeout: 90000 }, async () => {
  await backToMain()
  await cancelAllCards()
  await page.evaluate(() => document.activeElement && document.activeElement.blur())
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BODY')
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), ZOO)
  await page.keyboard.press('Meta+V')
  await page.waitForFunction((z) => document.querySelector('input[aria-label="Video link"]').value === z, ZOO, { timeout: 5000 })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Video link', null, { timeout: 5000 }) // the field gets the focus a moment later
  await page.keyboard.press('Meta+Enter')
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
  assert.equal(await page.inputValue('input[aria-label="Video link"]'), '')
  await cancelAllCards()
})

const LIVE_CANDIDATES = [process.env.E2E_LIVE_URL, 'https://www.youtube.com/watch?v=4xDzrJKXOOY', 'https://www.youtube.com/watch?v=jfKfPfyJRdk', 'https://www.youtube.com/watch?v=5qap5aO4i9A', 'https://www.youtube.com/watch?v=Dx5qFachd3A'].filter(Boolean)
function findLive() {
  for (const u of LIVE_CANDIDATES) {
    try {
      const j = JSON.parse(execFileSync('/opt/homebrew/bin/yt-dlp', ['--ignore-config', '--flat-playlist', '-J', '--no-warnings', u], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 90000, maxBuffer: 5e7 }))
      if (j.is_live || j.live_status === 'is_live') return u
    } catch { /* not live or not available */ }
  }
  return null
}
test('24. live stream: Live badge, time and size, Stop recording gives a playable file', { timeout: 240000 }, async (t) => {
  const live = findLive()
  if (!live) { t.skip('no live stream found right now'); return }
  console.log('  live stream:', live)
  await backToMain()
  cleanFolder()
  await configure({ quality: '720p' })
  await submit(live)
  const card = page.locator('.card').last()
  await card.locator('.live-badge').waitFor({ timeout: 120000 })
  assert.match(await card.locator('.live-badge').innerText(), /Live/)
  assert.equal(await card.locator('.percent').count(), 0, 'no percent for a live stream')
  await card.locator('.live-time').waitFor({ timeout: 90000 })
  const secs = async () => { const m = /^(\d+):(\d\d)$/.exec(await card.locator('.live-time').innerText()); return m ? Number(m[1]) * 60 + Number(m[2]) : 0 }
  await page.waitForFunction(() => /^0:0[2-9]$|^0:[1-5]\d$/.test(document.querySelector('.card .live-time')?.textContent || ''), null, { timeout: 60000 })
  await page.waitForTimeout(500)
  await shot2('live-card.png')
  assert.match(await card.locator('.live-size').innerText(), /^\d+(\.\d)? (KB|MB|GB)$/)
  assert.equal(await card.locator('button:has-text("Stop recording")').count(), 1)
  assert.equal(await card.locator('button[aria-label="Pause"]').count(), 0, 'no pause for live')
  // The file also holds the few seconds YouTube keeps behind the live edge, so a timer of 2 to 3 s gives a file of 15 to 20 s.
  const shown = await secs()
  await card.locator('button:has-text("Stop recording")').click()
  await card.locator('.check').waitFor({ timeout: 90000 })
  await card.locator('button:has-text("Show in Finder")').waitFor()
  assert.equal(await card.locator('.live-badge').count(), 0, 'badge goes when recording ends')
  const fs = files().filter((f) => !f.startsWith('.'))
  console.log('  files:', fs.join(' | '), `timer showed ${shown}s`)
  assert.ok(!fs.some((f) => /\.(part|ytdl)$/.test(f)), `leftovers: ${fs}`)
  const vid = fs.find((f) => /\.(mp4|mkv|ts|webm)$/.test(f))
  assert.ok(vid, `no video file in ${fs}`)
  const d = duration(vid); console.log('  recorded duration', d)
  assert.ok(d >= 10 && d <= 20, `duration ${d}`)
  assert.match(streams(vid), /"codec_type": "video"/)
  // it also lands in the history
  await page.click('.nav [role=tab]:has-text("History")'); await page.locator('.hrow').first().waitFor()
  const hrow = page.locator('.hrow').first()
  assert.match(await hrow.innerText(), /Live recording/); assert.equal(await hrow.locator('.gone').count(), 0)
  await page.click('.nav [role=tab]:has-text("Downloads")')
  await page.click('.list-head button')
})

test('25. yt-dlp update: installs a checked copy into user data and the app uses it', { timeout: 420000 }, async () => {
  const rel = await (await fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', { headers: { 'User-Agent': 'vd-e2e' } })).json()
  const tag = rel.tag_name
  console.log('  latest release:', tag)
  const x = await launchExtra({ noUpdate: false })
  const bin = join(x.ud, 'bin', 'yt-dlp')
  let info
  const t0 = Date.now()
  while (Date.now() - t0 < 240000) {
    info = await x.p.evaluate(() => window.api.getToolInfo())
    if (info.source === 'app' && (info.phase === 'ok' || info.phase === 'uptodate')) break
    if (info.phase === 'error') break
    await x.p.waitForTimeout(1000)
  }
  console.log('  tool info:', JSON.stringify({ ...info, path: info.path.replace(x.ud, '<userData>') }))
  assert.equal(info.phase, 'ok', info.message)
  assert.equal(info.source, 'app'); assert.equal(info.path, bin); assert.equal(info.version, tag)
  assert.ok(existsSync(bin)); assert.equal(statSync(bin).mode & 0o777, 0o755)
  assert.equal(execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim(), tag, '--version matches the release tag')
  assert.deepEqual(readdirSync(join(x.ud, 'bin')), ['yt-dlp'], 'no temp file left')
  assert.throws(() => execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', bin], { stdio: 'pipe' }), 'no quarantine flag')
  assert.ok(settingsFile(x.ud).lastUpdateCheck > Date.now() - 600000)
  // settings show it, and Check for updates says up to date
  await x.p.click('button[aria-label="Settings"]'); await x.p.locator('.panel').waitFor()
  assert.equal(await x.p.locator('#s-tool').innerText(), `yt-dlp ${tag} · kept up to date by this app`)
  await x.p.locator('.panel button:has-text("Check for updates")').click()
  await x.p.locator('.panel [aria-label="Download tool"] [role=status]:has-text("Up to date")').waitFor({ timeout: 60000 })
  await x.p.click('.panel .back'); await x.p.locator('.panel').waitFor({ state: 'detached' })
  // the app runs the installed copy
  await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
  let used = false
  for (let i = 0; i < 80 && !used; i++) {
    used = execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').some((l) => l.startsWith(bin + ' '))
    await x.p.waitForTimeout(250)
  }
  assert.ok(used, 'the installed yt-dlp was started by the app')
  await x.p.waitForFunction(() => /Me at the zoo/.test(document.querySelector('.card .title')?.textContent || ''), null, { timeout: 90000 })
  for (const b of await x.p.locator('.card button[aria-label="Cancel download"]').all()) await b.click().catch(() => {})
  await x.close()
  rmSync(join(SAVE, '..', 'x'), { force: true })
})


// ---- alerts, play, history search, disk warning, Dock progress (fake tool: fast, no network) ----
const stubOpen = (a) => a.evaluate(({ shell }) => { globalThis.__opened = []; shell.openPath = async (p) => { globalThis.__opened.push(p); return '' } })
const opened = (a) => a.evaluate(() => globalThis.__opened)
const fakeEnv = (dir, extra = {}) => { const log = join(dir, 'log.txt'); writeFileSync(log, ''); return { VD_YTDLP: makeFake(dir), VD_FAKE_LOG: log, VD_FAKE_MODE: 'ok', VD_FAKE_OUT: join(dir, 'out'), ...extra } }
const THUMB = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%2290%22%3E%3Crect width=%22160%22 height=%2290%22 fill=%22%23a0602f%22/%3E%3C/svg%3E'

test('26. play a finished video: thumbnail, title, Play button, keyboard, missing file, unknown paths refused', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const x = await launchExtra({ env: fakeEnv(dir) })
  try {
    await stubOpen(x.a)
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
    const card = x.p.locator('.card').last()
    await card.locator('.check').waitFor({ timeout: 30000 })
    await card.locator('.thumb img').waitFor()
    await x.p.waitForTimeout(900)
    const file = join(dir, 'out', 'Fake video.mp4')
    assert.equal(await card.locator('.thumb.playable').count(), 1); assert.equal(await card.locator('.title.playable').count(), 1)
    assert.equal(await card.locator('button[data-tip="Play"]').count(), 1, 'Play icon button')
    assert.equal(await card.locator('.thumb').evaluate((e) => getComputedStyle(e).cursor), 'pointer')
    assert.equal(await card.locator('.title').evaluate((e) => getComputedStyle(e).cursor), 'pointer')
    await assertLayout('finished card with Play', x.p)
    await card.hover(); await card.locator('button[data-tip="Play"]').hover(); await x.p.waitForTimeout(700)
    await shot2('finished-card-play.png', x.p)
    await card.locator('.thumb').click()
    await card.locator('.title').click()
    await card.locator('button[data-tip="Play"]').click()
    await card.locator('.title').focus(); await x.p.keyboard.press('Enter')
    await card.locator('.thumb').focus(); await x.p.keyboard.press(' ')
    await x.p.waitForTimeout(300)
    assert.deepEqual(await opened(x.a), [file, file, file, file, file], 'every click and key opens the downloaded file')
    // unknown paths are refused and never opened
    for (const bad of ['/etc/hosts', join(dir, 'out', '..', 'log.txt'), join(dir, 'out'), '', 'relative.mp4'])
      assert.equal(await x.p.evaluate((b) => window.api.openPath(b), bad), 'refused', `refused: ${bad}`)
    assert.equal((await opened(x.a)).length, 5)
    // the file is gone: say so in place, do not throw
    rmSync(file)
    await card.locator('.thumb').click()
    await card.locator('.gone:has-text("File moved or deleted")').waitFor()
    assert.equal(await card.locator('.thumb.playable').count(), 0); assert.equal(await card.locator('button[data-tip="Play"]').count(), 0)
    assert.equal((await opened(x.a)).length, 5, 'nothing opened for a missing file')
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('27. history: search (case, accents), empty state, Escape, thumbnails, play', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  mkdirSync(join(dir, 'out'), { recursive: true })
  const f1 = join(dir, 'out', 'Cafe.mp4'), f2 = join(dir, 'out', 'Zoo.mp4'), folder = join(dir, 'out', 'Clips')
  mkdirSync(folder); writeFileSync(f1, 'x'); writeFileSync(f2, 'x')
  const e = (id, title, o = {}) => ({ id, title, url: `https://example.com/${id}`, site: 'Youtube', domain: 'youtube.com', thumbnail: THUMB, path: '', size: 123456, date: Date.now() - 1000 * id.length, quality: '720p MP4', status: 'done', ...o })
  const history = [
    e('a', 'Café del Mar', { path: f1 }), e('bb', 'Me at the zoo', { path: f2 }),
    e('ccc', 'Ärger im Büro', { site: 'Vimeo', domain: 'vimeo.com', thumbnail: '', path: join(dir, 'out', 'gone.mp4') }),
    e('dddd', 'Short clips', { count: 3, path: folder })
  ]
  const x = await launchExtra({ env: fakeEnv(dir), history })
  try {
    await stubOpen(x.a)
    await x.p.click('.nav [role=tab]:has-text("History")'); await x.p.locator('.hrow').first().waitFor()
    assert.equal(await x.p.locator('.hrow').count(), 4)
    assert.equal(await x.p.locator('input[aria-label="Search history"]').getAttribute('placeholder'), 'Search history')
    assert.equal(await x.p.locator('.hrow .hthumb img').count(), 3, 'three have a picture')
    assert.equal(await x.p.locator('.hrow .hthumb .thumb-empty').count(), 1, 'the old entry keeps the placeholder')
    await x.p.waitForTimeout(500); await assertLayout('history with pictures', x.p)
    const search = x.p.locator('input[aria-label="Search history"]')
    const titles = () => x.p.locator('.hrow .title').allInnerTexts()
    await search.fill('CAFE'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 1)
    assert.deepEqual(await titles(), ['Café del Mar'])
    await search.fill('café'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 1)
    await search.fill('buro'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 1)
    assert.deepEqual(await titles(), ['Ärger im Büro'])
    await search.fill('VIMEO.com'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 1)
    await search.fill('YOUTUBE'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 3)
    await search.fill('a'); await x.p.waitForTimeout(500)
    await shot2('history-search-thumbs.png', x.p)
    await search.fill('zzqq'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 0)
    assert.match(await x.p.locator('.empty').innerText(), /^No downloads match "zzqq"\s+Clear search$/)
    await assertLayout('history empty search', x.p)
    await shot2('history-search-empty.png', x.p)
    await x.p.click('.empty button:has-text("Clear search")')
    await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 4)
    assert.equal(await search.inputValue(), '')
    await search.fill('zoo'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 1)
    await search.press('Escape'); await x.p.waitForFunction(() => document.querySelectorAll('.hrow').length === 4)
    assert.equal(await search.inputValue(), '', 'Escape clears the search')
    // play: thumbnail and title of a row, keyboard, a folder for a batch row, nothing for a missing file
    const row = (t) => x.p.locator(`.hrow:has(.title:text-is("${t}"))`)
    await row('Café del Mar').locator('.hthumb').click()
    await row('Me at the zoo').locator('.title').click()
    await row('Me at the zoo').locator('.title').focus(); await x.p.keyboard.press('Enter')
    await row('Short clips').locator('.hthumb').click()
    await x.p.waitForTimeout(300)
    assert.deepEqual(await opened(x.a), [f1, f2, f2, folder])
    assert.equal(await row('Ärger im Büro').locator('.hthumb.playable').count(), 0, 'a missing file cannot be played')
    assert.equal(await row('Ärger im Büro').locator('.gone').innerText(), 'File moved or deleted')
    rmSync(f1)
    await row('Café del Mar').locator('.hthumb').click()
    await row('Café del Mar').locator('.gone:has-text("File moved or deleted")').waitFor()
    assert.equal((await opened(x.a)).length, 4)
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('28. disk space warning: shows with low space, Download anyway proceeds, Change folder re-checks', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const other = join(dir, 'other'); mkdirSync(other)
  const x = await launchExtra({ env: fakeEnv(dir, { VD_FAKE_FREE_BYTES: String(800e6), VD_FAKE_SIZE: String(1.2e9) }) })
  try {
    await x.p.fill('input[aria-label="Video link"]', ZOO)
    await x.p.locator('.pv-title').waitFor({ timeout: 20000 })
    await x.p.click('button.go')
    const warn = x.p.locator('.hint.disk')
    await warn.waitFor()
    assert.equal(await warn.locator('span').first().innerText(), 'Only 800 MB free on this disk. This download needs about 1.2 GB.')
    assert.deepEqual(await warn.locator('button').allInnerTexts(), ['Download anyway', 'Change folder'])
    assert.equal(await x.p.locator('.card').count(), 0, 'nothing starts until the user decides')
    await assertLayout('disk warning', x.p)
    await shot2('disk-warning.png', x.p)
    // typing a new link clears the warning
    await x.p.fill('input[aria-label="Video link"]', ''); await x.p.locator('.hint.disk').waitFor({ state: 'detached' })
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.locator('.pv-title').waitFor({ timeout: 20000 })
    await x.p.click('button.go'); await warn.waitFor()
    // Change folder: pick a folder, the check runs again (space is still fake-low)
    await x.a.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, other)
    await x.p.click('.hint.disk button:has-text("Change folder")')
    await x.p.waitForFunction((n) => document.querySelector('.folder strong')?.textContent === n, 'other')
    await x.p.locator('.hint.disk').waitFor()
    assert.equal(await x.p.locator('.card').count(), 0)
    // Download anyway
    await x.p.click('.hint.disk button:has-text("Download anyway")')
    const card = x.p.locator('.card').last()
    await card.locator('.check').waitFor({ timeout: 30000 })
    assert.equal(await x.p.locator('.hint.disk').count(), 0)
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
  // plenty of room: no warning, the download just starts
  const dir2 = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const y = await launchExtra({ env: fakeEnv(dir2, { VD_FAKE_FREE_BYTES: String(50e9), VD_FAKE_SIZE: String(1.2e9) }) })
  try {
    await y.p.fill('input[aria-label="Video link"]', ZOO); await y.p.locator('.pv-title').waitFor({ timeout: 20000 })
    await y.p.click('button.go')
    await y.p.locator('.card .check').waitFor({ timeout: 30000 })
    assert.equal(await y.p.locator('.hint.disk').count(), 0)
  } finally { await y.close(); rmSync(dir2, { recursive: true, force: true }) }
  // size unknown and under 1 GB free: warns too
  const dir3 = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const z = await launchExtra({ env: fakeEnv(dir3, { VD_FAKE_FREE_BYTES: String(900e6) }) })
  try {
    await z.p.fill('input[aria-label="Video link"]', ZOO); await z.p.locator('.pv-title').waitFor({ timeout: 20000 })
    await z.p.click('button.go')
    await z.p.locator('.hint.disk:has-text("Only 900 MB free on this disk.")').waitFor()
  } finally { await z.close(); rmSync(dir3, { recursive: true, force: true }) }
})

test('29. notification: only when the window is in the background, once, honours the switch, click shows the card', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const x = await launchExtra({ env: fakeEnv(dir) })
  try {
    await x.a.evaluate(({ Notification }) => {
      globalThis.__notes = []; globalThis.__noteObjs = []
      Notification.isSupported = () => true
      Notification.prototype.show = function () { globalThis.__notes.push({ title: this.title, body: this.body }); globalThis.__noteObjs.push(this) }
    })
    const notes = () => x.a.evaluate(() => globalThis.__notes)
    const run = async (n) => { await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go'); await x.p.locator('.card .check').nth(n).waitFor({ timeout: 30000 }); await x.p.waitForTimeout(400) }
    // window in front: nothing
    await x.a.evaluate(() => { globalThis.__vdFocus = true })
    await run(0)
    assert.deepEqual(await notes(), [])
    // window in the background: one message
    await x.a.evaluate(() => { globalThis.__vdFocus = false })
    await run(1)
    assert.deepEqual(await notes(), [{ title: 'Download finished', body: 'Fake video' }])
    // clicking it shows the Downloads tab and the card
    await x.p.click('.nav [role=tab]:has-text("History")'); await x.p.locator('.hrow').first().waitFor()
    await x.a.evaluate(() => globalThis.__noteObjs[0].emit('click'))
    await x.p.locator('.nav [role=tab][aria-selected=true]:has-text("Downloads")').waitFor()
    await x.p.locator('.card').first().waitFor()
    // switch off in Settings: no message
    await x.p.click('button[aria-label="Settings"]'); await x.p.locator('.panel').waitFor()
    assert.equal(await x.p.locator('.panel [role=switch]:has-text("Notify when done")').getAttribute('aria-checked'), 'true')
    await x.p.locator('.panel [role=switch]:has-text("Notify when done")').click(); await x.p.waitForTimeout(400)
    assert.equal(JSON.parse(readFileSync(join(x.ud, 'settings.json'), 'utf8')).notify, false)
    await x.p.click('.panel .back'); await x.p.locator('.panel').waitFor({ state: 'detached' })
    await run(2)
    assert.equal((await notes()).length, 1, 'no message when the switch is off')
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
  // a failed download in the background says so
  const dir2 = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const y = await launchExtra({ env: fakeEnv(dir2, { VD_FAKE_MODE: 'fail' }) })
  try {
    await y.a.evaluate(({ Notification }) => { globalThis.__notes = []; Notification.isSupported = () => true; Notification.prototype.show = function () { globalThis.__notes.push({ title: this.title, body: this.body }) }; globalThis.__vdFocus = false })
    await y.p.fill('input[aria-label="Video link"]', ZOO); await y.p.click('button.go')
    await y.p.locator('.card .error-text').waitFor({ timeout: 30000 }); await y.p.waitForTimeout(400)
    const n = await y.a.evaluate(() => globalThis.__notes)
    assert.equal(n.length, 1); assert.equal(n[0].title, 'Download failed')
  } finally { await y.close(); rmSync(dir2, { recursive: true, force: true }) }
})

test('30. Dock progress and badge follow the running downloads', { timeout: 120000 }, async (t) => {
  if (process.platform !== 'darwin') return t.skip('Mac only check')
  const dir = mkdtempSync(join(tmpdir(), 'vd-fake-'))
  const x = await launchExtra({ env: fakeEnv(dir, { VD_FAKE_MODE: 'prog' }) })
  try {
    await x.a.evaluate(({ BrowserWindow, app }) => {
      globalThis.__bars = []; globalThis.__badges = []
      BrowserWindow.prototype.setProgressBar = function (p, o) { globalThis.__bars.push([p, o ?? null]) }
      app.setBadgeCount = (n) => { globalThis.__badges.push(n); return true }
    })
    await x.p.fill('input[aria-label="Video link"]', ZOO); await x.p.click('button.go')
    await x.p.waitForFunction(() => /40/.test(document.querySelector('.card .percent')?.textContent || ''), null, { timeout: 30000 })
    await x.p.waitForTimeout(600)
    const last = (k) => x.a.evaluate((_, k) => globalThis[k].at(-1), k)
    assert.equal((await last('__bars'))[0], 0.4); assert.equal(await last('__badges'), 1)
    await x.p.locator('.card button[aria-label="Cancel download"]').click()
    await x.p.locator('.card:has-text("Cancelled")').waitFor({ timeout: 15000 })
    await x.p.waitForTimeout(600)
    assert.equal((await last('__bars'))[0], -1, 'bar is cleared when nothing runs'); assert.equal(await last('__badges'), 0)
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})


// ---- app updates (Mac): a local server plays GitHub. The running app is never replaced here (an unpackaged run refuses to install). ----
test('31. app update: download, check, ready chip, Later, Settings, bad checksum, switch off, downloads running', { timeout: 240000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), 'vd-upd-'))
  const plistOf = (id, ver) => `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${ver}</string><key>CFBundleName</key><string>Fake</string></dict></plist>`
  const appId = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', join(root, 'node_modules/electron/dist/Electron.app/Contents/Info.plist')], { encoding: 'utf8' }).trim()
  const zipFor = (name, id, ver) => {
    const d = join(work, name); mkdirSync(join(d, 'Fake.app/Contents'), { recursive: true })
    writeFileSync(join(d, 'Fake.app/Contents/Info.plist'), plistOf(id, ver))
    writeFileSync(join(d, 'Fake.app/Contents/pad.bin'), Buffer.alloc(300000, 7))
    const z = join(work, name + '.zip')
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(d, 'Fake.app'), z])
    return readFileSync(z)
  }
  const ZNAME = 'Haho-Video-Downloader-99.9.9-mac-arm64.zip'
  const good = zipFor('good', appId, '99.9.9')
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  let mode = 'good'
  const hits = []
  const server = createServer((req, res) => {
    hits.push(req.url)
    const base = `http://127.0.0.1:${server.address().port}`
    if (req.url === '/release.json') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ tag_name: 'v99.9.9', draft: false, prerelease: false, assets: [
        { name: ZNAME, browser_download_url: `${base}/${ZNAME}` }, { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt` }] }))
    }
    if (req.url === '/' + ZNAME) { res.setHeader('content-length', good.length); return res.end(good) }
    if (req.url === '/SHA256SUMS.txt') return res.end(`${mode === 'badsum' ? '0'.repeat(64) : sha(good)}  ${ZNAME}\n`)
    res.statusCode = 404; res.end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const feed = `http://127.0.0.1:${server.address().port}/release.json`
  const env = { VD_UPDATE_FEED: feed, VD_UPDATE_DELAY_MS: '300' }
  const status = (x) => x.p.locator('#s-appstatus')
  const openS = async (x) => { await x.p.click('button[aria-label="Settings"]'); await x.p.locator('.panel').waitFor() }
  const closeS = async (x) => { await x.p.click('.panel .back'); await x.p.locator('.panel').waitFor({ state: 'detached' }) }
  try {
    // 1. automatic: downloads, verifies, chip shows
    const x = await launchExtra({ env })
    const chip = x.p.locator('.chip[aria-label="App update"]')
    await chip.waitFor({ timeout: 30000 })
    assert.match(await chip.innerText(), /Version 99\.9\.9 is ready/)
    assert.deepEqual((await chip.locator('button').allInnerTexts()), ['Restart now', 'Later'])
    const dir = join(x.ud, 'app-update')
    assert.ok(existsSync(join(dir, 'new', 'Fake.app', 'Contents', 'Info.plist')), 'unpacked bundle kept for install')
    assert.ok(!existsSync(join(dir, ZNAME)), 'zip removed after unpack')
    await x.p.screenshot({ path: join(SHOTS2, 'app-update-chip.png') })
    await openS(x)
    assert.equal(await x.p.locator('#s-appver').innerText(), `Version ${await x.a.evaluate(({ app }) => app.getVersion())}`)
    assert.equal(await status(x).innerText(), 'Version 99.9.9 is ready')
    assert.ok(await x.p.locator('.panel button:has-text("Restart now")').isVisible())
    assert.equal(await x.p.locator('.panel [role=switch]:has-text("Update the app automatically")').getAttribute('aria-checked'), 'true')
    assert.ok((await x.p.locator('.panel').innerText()).includes('Download tool (yt-dlp)'))
    await x.p.locator('[aria-label="App updates"]').scrollIntoViewIfNeeded(); await x.p.waitForTimeout(600)
    await x.p.screenshot({ path: join(SHOTS2, 'app-update-settings.png') })
    await closeS(x)
    await x.p.locator('.chip[aria-label="App update"] button:has-text("Later")').click()
    await chip.waitFor({ state: 'detached' })
    // Later hides it for this launch only
    await openS(x); assert.equal(await status(x).innerText(), 'Version 99.9.9 is ready'); await closeS(x)
    await x.close()

    // 2. downloads running: Restart now asks, Restart when done waits, Cancel goes back
    const dl = mkdtempSync(join(tmpdir(), 'vd-upd-fake-'))
    const y = await launchExtra({ env: { ...env, ...fakeEnv(dl, { VD_FAKE_MODE: 'prog' }) } })
    const chip2 = y.p.locator('.chip[aria-label="App update"]')
    await chip2.waitFor({ timeout: 30000 })
    await y.p.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=aaaaaaaaaaa'); await y.p.click('button.go')
    await y.p.waitForFunction(() => /40/.test(document.querySelector('.card')?.textContent || ''), null, { timeout: 30000 })
    await chip2.locator('button:has-text("Restart now")').click()
    await chip2.locator('text=Downloads are running. Restart when they finish?').waitFor()
    assert.deepEqual(await chip2.locator('button').allInnerTexts(), ['Restart when done', 'Cancel'])
    await chip2.locator('button:has-text("Cancel")').click()
    await chip2.locator('text=Version 99.9.9 is ready').waitFor()
    await chip2.locator('button:has-text("Restart now")').click()
    await chip2.locator('button:has-text("Restart when done")').click()
    await chip2.locator('text=Restarting when downloads finish').waitFor()
    // the download ends -> it would restart (unpackaged: nothing is replaced), and the waiting state clears
    await y.p.locator('.card button[aria-label="Cancel download"]').first().click()
    await chip2.locator('text=Version 99.9.9 is ready').waitFor({ timeout: 15000 })
    await y.close(); rmSync(dl, { recursive: true, force: true })

    // 3. bad checksum: plain error, download removed
    mode = 'badsum'
    const z = await launchExtra({ env: { VD_UPDATE_FEED: feed, VD_UPDATE_DELAY_MS: '600000' } })
    await openS(z)
    assert.equal(await status(z).innerText(), '')
    await z.p.locator('.panel button:has-text("Check now")').click()
    await z.p.locator('#s-appstatus:has-text("did not pass the safety check")').waitFor({ timeout: 30000 })
    assert.ok(!existsSync(join(z.ud, 'app-update')), 'nothing left on disk after a failed check')
    assert.equal(await z.p.locator('.chip[aria-label="App update"]').count(), 0)
    await z.p.screenshot({ path: join(SHOTS2, 'app-update-error.png') })
    await z.close()

    // 4. automatic updates off: only "available" with a Download button
    mode = 'good'
    const w = await launchExtra({ env, settings: { appAutoUpdate: false } })
    await openS(w)
    await w.p.locator('#s-appstatus:has-text("Version 99.9.9 is available")').waitFor({ timeout: 30000 })
    assert.equal(await w.p.locator('.chip[aria-label="App update"]').count(), 0)
    assert.ok(!existsSync(join(w.ud, 'app-update', 'new')), 'nothing downloaded yet')
    await w.p.locator('.panel button:has-text("Download")').click()
    await w.p.locator('#s-appstatus:has-text("Version 99.9.9 is ready")').waitFor({ timeout: 30000 })
    assert.ok(existsSync(join(w.ud, 'app-update', 'new', 'Fake.app')))
    await w.close()
    assert.ok(hits.includes('/release.json'))
  } finally { server.close(); rmSync(work, { recursive: true, force: true }) }
})

test('26. top bar fade: list scrolls under it, buttons stay readable and clickable', { timeout: 180000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-topbar-'))
  const x = await launchExtra({ settings: { maxParallel: 1 }, env: { VD_YTDLP: makeToolkit(dir), VD_FAKE_LOG: join(dir, 'log.txt'), VD_FAKE_CANNED: '1', VD_FAKE_STEPS: '200' } })
  const P = x.p
  for (const id of ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7']) {
    await P.fill('input[aria-label="Video link"]', `https://www.youtube.com/watch?v=${id}`); await P.click('button.go')
    await P.locator(`.card:has(.title:text-is("Clip ${id}"))`).waitFor({ timeout: 20000 })
  }
  await P.waitForTimeout(600)
  const over = await P.locator('main').evaluate((m) => { m.scrollTop = 150; return m.scrollHeight - m.clientHeight })
  assert.ok(over > 150, `list is long enough to scroll (${over})`)
  await P.waitForTimeout(300)
  assert.ok(await P.locator('main').evaluate((m) => m.scrollTop) > 100, 'list is scrolled')
  const bf = await P.locator('.topbar').evaluate((e) => { const c = getComputedStyle(e, '::before'); return { f: c.backdropFilter || c.webkitBackdropFilter, pe: c.pointerEvents } })
  assert.ok(bf.f && bf.f !== 'none', `backdrop-filter: ${bf.f}`)
  assert.equal(bf.pe, 'none')
  await shot2('topbar-scrolled.png', P); await shot1('topbar-scrolled.png')
  // nav tabs and gear are the top element at their centres (nothing blocks them)
  for (const sel of ['.nav [role=tab]:nth-child(1)', '.nav [role=tab]:last-of-type', 'button[aria-label="Settings"]']) {
    const ok = await P.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e === t || e.contains(t) })
    assert.ok(ok, `${sel} is not blocked`)
  }
  await P.locator('button[aria-label="Settings"]').click()
  await P.locator('.panel').waitFor()
  await P.click('.panel .back'); await P.locator('.panel').waitFor({ state: 'detached' })
  await x.close()
})

test('32. Old TV: a video the TV cannot play is converted, cancel keeps the download, a good file is left alone', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-tv-')), out = join(dir, 'out'); mkdirSync(out)
  const make = (name, sec, size, ...codec) => execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=60:d=${sec}`, '-f', 'lavfi', '-i', `sine=d=${sec}`, ...codec, '-shortest', join(dir, name)])
  const vp9 = ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-strict', '-2']
  make('bad.mp4', 4, '1920x1080', ...vp9)
  make('long.mp4', 90, '1920x1080', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac')
  make('good.mp4', 2, '1280x720', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart')
  make('hdr.mp4', 2, '2560x1440', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-profile:v', '2', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc', '-c:a', 'libopus', '-strict', '-2')
  // A fake yt-dlp that "downloads" one of the files above, named by the id in the link.
  const tool = join(dir, 'yt')
  writeFileSync(tool, `#!/bin/bash
[ "$1" = "--version" ] && { echo fake; exit 0; }
[ "$1" = "--help" ] && exit 0
url="\${@: -1}"; id="\${url##*v=}"
if [[ " $* " == *" -J "* ]]; then echo "{\\"_type\\":\\"video\\",\\"title\\":\\"$id\\",\\"duration\\":4,\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"formats\\":[]}"; exit 0; fi
out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
t='${FILE_NAME}'; final="\${out//"\$t"/$id}"; final="\${final//%(ext)s/mp4}"
mkdir -p "$(dirname "$final")"
echo "VDMETA {\\"title\\":\\"$id\\",\\"thumbnail\\":\\"\\",\\"filename\\":\\"$final\\",\\"extractor_key\\":\\"Youtube\\",\\"webpage_url_domain\\":\\"youtube.com\\",\\"playlist_index\\":null}"
cp "${dir}/$id.mp4" "$final"
echo "VDFILE $final"
`); chmodSync(tool, 0o755)
  const x = await launchExtra({ settings: { folder: out, options: { quality: '720' } }, env: { VD_YTDLP: tool } })
  const P = x.p, saved = (id) => join(out, 'YouTube', `${id} (TV).mp4`)
  const info = (f) => JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f], { encoding: 'utf8' })).streams
  const go = async (id) => { await P.fill('input[aria-label="Video link"]', `https://www.youtube.com/watch?v=${id}`); await P.click('button.go'); return P.locator(`.card:has(.title:text-is("${id}"))`) }
  try {
    await P.locator('main [role=radiogroup][aria-label="Quality"]').getByRole('radio', { name: 'Old TV', exact: true }).click()
    await assertLayout('old tv pill', P)
    const bad = await go('bad')
    await bad.locator('.check').waitFor({ timeout: 60000 })
    const [v, a] = info(saved('bad'))
    assert.deepEqual([v.codec_name, v.profile, v.width, v.height, v.pix_fmt, a.codec_name], ['h264', 'High', 1920, 1080, 'yuv420p', 'aac'])
    assert.equal(v.avg_frame_rate, '30/1'); assert.ok(v.level <= 41)

    const good = await go('good')
    await good.locator('.check').waitFor({ timeout: 30000 })
    assert.ok(readFileSync(saved('good')).equals(readFileSync(join(dir, 'good.mp4'))), 'a good file is not touched')

    // 10-bit HDR stays HDR: HEVC in MKV, and the first MP4 is gone.
    const hdr = await go('hdr')
    await hdr.locator('.check').waitFor({ timeout: 60000 })
    const [hv, ha] = info(join(out, 'YouTube', 'hdr (TV).mkv'))
    assert.deepEqual([hv.codec_name, hv.profile, hv.width, hv.height, hv.pix_fmt, hv.color_transfer, hv.color_primaries, ha.codec_name], ['hevc', 'Main 10', 1920, 1080, 'yuv420p10le', 'smpte2084', 'bt2020', 'aac'])
    assert.ok(!existsSync(saved('hdr')))

    // The same in a playlist: the HDR video and the normal one, each with its own final file.
    await P.evaluate((u) => { window.__tv = []; window.api.onProgress((e) => { if (e.type === 'item' && e.patch.status === 'done') window.__tv.push(e.patch.path) })
      return window.api.enqueue({ id: 'tvlist', url: u + 'list', options: { quality: 'tv' }, playlist: { title: 'List', indexes: [1, 2], ids: ['hdr', 'bad'], urls: [u + 'hdr', u + 'bad'] } }) }, 'https://www.youtube.com/watch?v=')
    await P.waitForFunction(() => window.__tv.length === 2, null, { timeout: 60000 })
    const list = join(out, 'YouTube', 'List')
    assert.deepEqual(readdirSync(list).sort(), ['001 - hdr (TV).mkv', '002 - bad (TV).mp4'])
    assert.deepEqual((await P.evaluate(() => window.__tv)).sort(), readdirSync(list).sort().map((f) => join(list, f)))
    rmSync(list, { recursive: true })

    // A file that cannot be read says why, and the details are kept.
    writeFileSync(join(dir, 'junk.mp4'), 'not a video')
    const junk = await go('junk')
    await junk.locator('text=The app could not read the file.').waitFor({ timeout: 30000 })
    assert.match(readFileSync(join(x.ud, 'tv-errors.txt'), 'utf8'), /read\n {2}.*junk \(TV\)\.mp4\n {2}\S/)
    rmSync(saved('junk'))

    const long = await go('long')
    await long.locator('.meta:has-text("Converting for TV")').waitFor({ timeout: 30000 })
    assert.equal(await long.locator('button[aria-label="Pause"]').count(), 0, 'a conversion cannot pause')
    await shot2('old-tv-converting.png', P)
    await long.locator('button[aria-label="Cancel download"]').click()
    await long.locator('.meta:has-text("Cancelled")').waitFor({ timeout: 15000 })
    assert.deepEqual(readdirSync(join(out, 'YouTube')).sort(), ['bad (TV).mp4', 'good (TV).mp4', 'hdr (TV).mkv', 'long (TV).mp4'], 'no work file is left')
    assert.ok(readFileSync(saved('long')).equals(readFileSync(join(dir, 'long.mp4'))), 'the download is unchanged')
  } finally { await x.close(); rmSync(dir, { recursive: true, force: true }) }
})
