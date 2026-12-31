import { parseLine, isHttpUrl, friendlyError, errorLineId, cookieProblem, errorFix } from '../src/main/parse.ts'
import { mp4FastStart, TV_ENCODERS, TV_FORMAT, TV_SORT, tvArgs, tvEncoderTest, tvFinalName, tvPlan, tvProgress, tvReady, tvTempName, tvVerified } from '../src/main/tv.ts'
import { cleanName, cleanNameArgs, FILE_NAME } from '../src/main/cleanname.ts'
import { buildArgs, cookiesArgs, speedArgs, liveArgs, normalizeBrowser, normalizeSpeed, parseTime, validateCut, normalizeOptions, normalizeLangs, safeFolderName, batchFolderName, siteFolderName, formatSelector, isYouTubeUrl, DEFAULT_OPTIONS } from '../src/main/args.ts'
import { buildProbeArgs, parseProbe, formatDuration, estimateSizes, maxHeightOf, pillHints } from '../src/main/playlist.ts'
import { pickToStart, clampParallel, itemNext, groupState, sortRows, parseSpeed, formatSpeed, parseEta, summarize, summaryText, startOrder, applyOrder, moveWithin, settleOrder } from '../src/main/queue.ts'
import { addEntry, removeEntry, searchHistory, parseHistory, writeJsonAtomic, loadHistory, HISTORY_CAP } from '../src/main/history.ts'
import { findLink, parseWebloc, parseUrlFile, linkFromDrop, shouldOfferLink, domainOf } from '../src/main/link.ts'
import { parseSums, sha256, verifyChecksum, pickAssets, toolCandidates, selectTool, sameVersion, shouldAutoCheck, canInstallNow, DAY } from '../src/main/updater.ts'
import { compareSemver, isNewer, parseSemver, pickAppAssets, isAllowedUrl, checksumOk, buildInstallScript, shQuote, restartDecision, appRootOf, zipName, DOWNLOAD_PREFIX } from '../src/main/appupdate.ts'
import { ytdlpCandidates, toolPaths, ytdlpAsset, ytdlpInstallName, killPlan, salvagePlan, salvageArgs, salvageFinalName, isJobPartial, spawnOptions, jsRuntime, runtimeEnv, missingToolsMessage, browserOptions, effectiveBrowser, revealLabel, WIN_BROWSER_HINT } from '../src/main/platform.ts'
import { avoidReserved } from '../src/main/args.ts'
import { formatElapsed, formatBytes, qualityLabel, formatRate, displaySpeed, ordinal, placeLabel } from '../src/main/format.ts'
import { liveKind } from '../src/main/playlist.ts'
import { dockPlan, notifyDecision, diskDecision } from '../src/main/alerts.ts'
import { isKnownPath } from '../src/main/play.ts'
import { fold, dirOf } from '../src/main/format.ts'
import { existsSync, mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const FF = '/opt/homebrew/bin/ffmpeg'
const base = { url: 'https://www.youtube.com/watch?v=x', folder: '/tmp/o/', ffmpeg: FF }
const opts = (p = {}) => ({ ...DEFAULT_OPTIONS, ...p })
const args = (p = {}, extra = {}) => buildArgs({ ...base, options: opts(p), ...extra })
const val = (a, flag) => a[a.indexOf(flag) + 1]
const has = (a, flag) => a.includes(flag)

test('parseLine', () => {
  assert.equal(parseLine('VDPROG| 45.3%|1.20MiB/s|00:05').percent, 45.3)
  assert.equal(parseLine('VDPROG| 45.3%|1.20MiB/s|00:05').speed, '1.20MiB/s')
  assert.equal(parseLine('VDPROG|100.0%|Unknown B/s|Unknown').speed, '')
  const m = parseLine('VDMETA {"title":"Me | zoo","thumbnail":"https://i/x.jpg","filename":"/tmp/a/Me.mp4","extractor_key":"Youtube","webpage_url_domain":"youtube.com"}')
  assert.equal(m.title, 'Me | zoo'); assert.equal(m.site, 'Youtube'); assert.equal(m.domain, 'youtube.com')
  assert.deepEqual(parseLine('VDFILE /tmp/a/Me.mp4'), { kind: 'file', path: '/tmp/a/Me.mp4' })
  // The real form: JSON, so Windows cannot lose letters of the name.
  assert.deepEqual(parseLine('VDFILE "C:\\\\a\\\\\\u0627\\u0644\\u0644\\u0647 \\uff5c x.mp4"'), { kind: 'file', path: 'C:\\a\\الله ｜ x.mp4' })
  assert.equal(parseLine('VDFILE "broken'), null)
  assert.deepEqual(parseLine('[download] Downloading item 3 of 12'), { kind: 'item', pos: 3, total: 12 })
  assert.equal(parseLine('[download] Destination: x'), null)
  assert.equal(parseLine('VDMETA {broken'), null)
  assert.equal(parseLine('VDMETA {"title":"a","playlist_index":7}').index, 7, 'playlist position read from meta')
  assert.equal(parseLine('VDMETA {"title":"a","playlist_index":null}').index, 0, 'no position for single videos')
  assert.equal(errorLineId('ERROR: [youtube] abc123: Video unavailable'), 'abc123')
  assert.equal(errorLineId('ERROR: unable to download'), '')
})

test('isHttpUrl', () => {
  assert.ok(isHttpUrl('https://a.b/c') && isHttpUrl('http://a.b'))
  assert.ok(!isHttpUrl('file:///etc/passwd') && !isHttpUrl('javascript:1') && !isHttpUrl('nope') && !isHttpUrl(''))
})

test('friendlyError', () => {
  const signin = 'This post needs a sign-in. Turn on browser sign-in in Settings.'
  assert.equal(friendlyError('ERROR: [youtube] x: Sign in to confirm you’re not a bot'), signin)
  assert.equal(friendlyError('ERROR: Private video. Sign in if you\'ve been granted access'), signin)
  assert.equal(friendlyError('ERROR: [vimeo] login required'), signin)
  assert.equal(friendlyError('ERROR: Video unavailable'), 'This video is not available anymore.')
  assert.match(friendlyError('getaddrinfo failed'), /connection/)
  // Real yt-dlp texts for YouTube playlist links that cannot be opened.
  assert.match(friendlyError('ERROR: [youtube:tab] PLabc: Unable to download API page: HTTP Error 400: Bad Request (caused by <HTTPError 400: Bad Request>)'), /not complete/)
  assert.match(friendlyError('ERROR: [youtube:tab] PLabc: YouTube said: The playlist does not exist.'), /playlist was not found/)
  assert.match(friendlyError('ERROR: [youtube:tab] RDabc: YouTube said: This playlist type is unviewable.'), /kind of playlist/)
  assert.match(friendlyError('ERROR: [youtube] abc: Unable to download API page: HTTP Error 400: Bad Request'), /connection/)
  assert.equal(friendlyError('ERROR: Unsupported URL: https://example.com'), 'This link didn’t work. Check it and try again.')
  assert.equal(friendlyError(''), 'This link didn’t work. Check it and try again.')
  assert.ok(!/ERROR|yt-dlp|http/i.test(friendlyError('ERROR: [x] boom https://a')))
})

test('time validator', () => {
  assert.equal(parseTime('0:05'), 5); assert.equal(parseTime('1:30'), 90); assert.equal(parseTime('01:02:03'), 3723); assert.equal(parseTime(' 12:00 '), 720)
  for (const bad of ['', 'abc', '5', '1:60', '1:2:3:4', '-1:00', '1.5', '1:5x', '0:00:60', '1:60:00']) assert.equal(parseTime(bad), null, bad)
  assert.deepEqual(validateCut('', ''), { ok: true, section: null })
  assert.deepEqual(validateCut('0:05', '0:10'), { ok: true, section: '*0:05-0:10' })
  assert.deepEqual(validateCut('1:00', ''), { ok: true, section: '*1:00-inf' })
  assert.deepEqual(validateCut('', '0:30'), { ok: true, section: '*0:00-0:30' })
  assert.deepEqual(validateCut('0:10', '1:00:00'), { ok: true, section: '*0:10-1:00:00' })
  assert.equal(validateCut('abc', '').ok, false)
  assert.equal(validateCut('', 'x').ok, false)
  assert.match(validateCut('1:xx', '').error, /mm:ss/)
  assert.equal(validateCut('0:10', '0:10').ok, false)
  assert.match(validateCut('0:20', '0:10').error, /after/)
})

test('quality x format selectors', () => {
  assert.equal(formatSelector(opts()), 'bv*+ba[ext=m4a]/bv*+ba/b/b')
  assert.equal(formatSelector(opts({ quality: '4k' })), 'bv*[height<=2160]+ba[ext=m4a]/bv*[height<=2160]+ba/b[height<=2160]/b')
  assert.equal(formatSelector(opts({ quality: '1080' })), 'bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/bv*[height<=1080]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b')
  assert.ok(formatSelector(opts({ quality: '720' })).startsWith('bv*[vcodec^=avc1][height<=720]+ba[ext=m4a]/'))
  assert.ok(formatSelector(opts({ quality: '720' })).endsWith('/b[height<=720]/b'))
  assert.equal(formatSelector(opts({ quality: '720', videoFormat: 'mkv' })), 'bv*[height<=720]+ba/b[height<=720]/b')
  assert.equal(formatSelector(opts({ quality: 'best', videoFormat: 'mkv' })), 'bv*+ba/b/b')
  assert.equal(formatSelector(opts({ quality: 'audio' })), 'bestaudio/best')
  assert.equal(formatSelector(opts({ quality: 'audio', audioFormat: 'm4a' })), 'bestaudio[ext=m4a]/bestaudio/best')
  for (const q of ['best', '4k', '1080', '720', 'audio'])
    for (const vf of ['mp4', 'mkv']) assert.ok(formatSelector(opts({ quality: q, videoFormat: vf })).split('/').length >= 2)
})

test('video args', () => {
  for (const q of ['best', '4k', '1080', '720']) {
    const a = args({ quality: q })
    assert.equal(val(a, '-f'), formatSelector(opts({ quality: q })))
    assert.equal(val(a, '--merge-output-format'), 'mp4'); assert.equal(val(a, '--remux-video'), 'mp4')
    assert.ok(!has(a, '-x'))
  }
  const k = args({ quality: '1080', videoFormat: 'mkv' })
  assert.equal(val(k, '--merge-output-format'), 'mkv'); assert.equal(val(k, '--remux-video'), 'mkv')
  assert.ok(has(args(), '--no-playlist'))
  assert.ok(!has(args(), '--yes-playlist') && !has(args(), '--ignore-errors'))
  assert.equal(val(args(), '-o'), `/tmp/o/YouTube/${FILE_NAME}.%(ext)s`)
  assert.equal(args().at(-1), base.url); assert.equal(args().at(-2), '--')
  for (const x of args()) assert.equal(typeof x, 'string')
})

test('audio args', () => {
  for (const f of ['mp3', 'm4a', 'flac']) {
    const a = args({ quality: 'audio', audioFormat: f })
    assert.ok(has(a, '-x')); assert.equal(val(a, '--audio-format'), f)
    assert.ok(!has(a, '--merge-output-format') && !has(a, '--remux-video'))
  }
})

test('subtitles', () => {
  assert.ok(!has(args(), '--sub-langs') && !has(args(), '--embed-subs') && !has(args(), '--write-subs'))
  const f = args({ subs: 'file', subLangs: 'en' })
  assert.ok(has(f, '--write-subs')); assert.equal(val(f, '--sub-langs'), 'en'); assert.equal(val(f, '--convert-subs'), 'srt'); assert.ok(!has(f, '--embed-subs')); assert.ok(has(f, '--write-auto-subs'))
  const e = args({ subs: 'embed', subLangs: 'de' })
  assert.ok(has(e, '--embed-subs')); assert.equal(val(e, '--sub-langs'), 'de'); assert.ok(!has(e, '--write-subs'))
  const all = args({ subs: 'embed', subLangs: 'ALL' })
  assert.equal(val(all, '--sub-langs'), 'all'); assert.ok(!has(all, '--write-auto-subs'))
  assert.ok(!has(args({ subs: 'file', subLangs: 'en' }, { url: 'https://www.ted.com/talks/x' }), '--write-auto-subs'), 'no auto captions off YouTube')
  assert.equal(val(args({ subs: 'file', subLangs: '  ' }), '--sub-langs'), 'en')
  assert.equal(val(args({ subs: 'file', subLangs: 'en,de' }), '--sub-langs'), 'en,de')
  assert.ok(!has(args({ quality: 'audio', subs: 'embed' }), '--embed-subs'))
  assert.ok(has(args({ quality: 'audio', subs: 'file' }), '--write-subs'))
  assert.equal(normalizeLangs('en; rm -rf /'), 'enrm-rf')
  assert.equal(normalizeLangs(5), 'en')
})

test('cover and details', () => {
  assert.ok(!has(args(), '--embed-thumbnail'))
  const a = args({ extras: true })
  assert.ok(has(a, '--embed-thumbnail') && has(a, '--embed-metadata') && has(a, '--embed-chapters'))
  assert.ok(has(args({ extras: true, quality: 'audio', audioFormat: 'mp3' }), '--embed-thumbnail'))
  const fl = args({ extras: true, quality: 'audio', audioFormat: 'flac' })
  assert.ok(!has(fl, '--embed-thumbnail') && has(fl, '--embed-metadata'))
})

test('sponsorblock only on youtube', () => {
  assert.equal(val(args({ sponsor: true }), '--sponsorblock-remove'), 'sponsor,selfpromo,interaction')
  assert.ok(!has(args({ sponsor: false }), '--sponsorblock-remove'))
  assert.ok(!has(args({ sponsor: true }, { url: 'https://www.dailymotion.com/video/x1' }), '--sponsorblock-remove'))
  assert.ok(has(args({ sponsor: true }, { url: 'https://youtu.be/abc' }), '--sponsorblock-remove'))
  assert.ok(has(args({ sponsor: true }, { url: 'https://music.youtube.com/watch?v=a' }), '--sponsorblock-remove'))
  assert.ok(!has(args({ sponsor: true }, { url: 'https://notyoutube.com/x' }), '--sponsorblock-remove'))
  assert.ok(isYouTubeUrl('https://www.youtube.com/@x') && !isYouTubeUrl('nope'))
})

test('cut args', () => {
  const a = args({ from: '0:05', to: '0:10' })
  assert.equal(val(a, '--download-sections'), '*0:05-0:10'); assert.ok(has(a, '--force-keyframes-at-cuts'))
  assert.equal(val(args({ from: '1:00' }), '--download-sections'), '*1:00-inf')
  assert.ok(!has(args(), '--download-sections') && !has(args(), '--force-keyframes-at-cuts'))
  assert.ok(!has(args({ from: 'bad', to: '1:00' }), '--download-sections'), 'invalid cut is never passed on')
})

test('siteFolderName', () => {
  const cases = [
    ['https://www.youtube.com/watch?v=x', 'YouTube'], ['https://youtu.be/abc', 'YouTube'], ['https://m.youtube.com/watch?v=x', 'YouTube'],
    ['https://fb.watch/abc/', 'Facebook'], ['https://www.facebook.com/x/videos/1', 'Facebook'],
    ['https://www.instagram.com/reels/abc/', 'Instagram'], ['https://www.tiktok.com/@a/video/1', 'TikTok'],
    ['https://x.com/a/status/1', 'X'], ['https://twitter.com/a/status/1', 'X'],
    ['https://vimeo.com/1', 'Vimeo'], ['https://www.dailymotion.com/video/x1', 'Dailymotion'],
    ['https://www.reddit.com/r/a/', 'Reddit'], ['https://www.twitch.tv/a', 'Twitch'], ['https://soundcloud.com/a/b', 'SoundCloud'],
    ['https://www.ted.com/talks/x', 'Ted'], ['https://news.example.co/x', 'Example'],
    ['not a url', 'Other'], ['', 'Other']
  ]
  for (const [u, n] of cases) assert.equal(siteFolderName(u), n, u)
})

test('output paths use the site folder', () => {
  const o = (url, p) => val(args({}, { url, ...(p ? { batch: p } : {}) }), '-o')
  assert.equal(o('https://youtu.be/abc'), `/tmp/o/YouTube/${FILE_NAME}.%(ext)s`)
  assert.equal(o('https://m.youtube.com/watch?v=x'), `/tmp/o/YouTube/${FILE_NAME}.%(ext)s`)
  assert.equal(o('https://fb.watch/abc/'), `/tmp/o/Facebook/${FILE_NAME}.%(ext)s`)
  assert.equal(o('https://www.instagram.com/reels/abc/'), `/tmp/o/Instagram/${FILE_NAME}.%(ext)s`)
  assert.equal(o('https://www.ted.com/talks/x'), `/tmp/o/Ted/${FILE_NAME}.%(ext)s`)
  assert.equal(o('not a url'), `/tmp/o/Other/${FILE_NAME}.%(ext)s`)
  assert.equal(o('https://www.ted.com/playlists/1', { title: 'Best of', index: 1, siteUrl: 'https://www.ted.com/playlists/1' }), `/tmp/o/Ted/Best of/001 - ${FILE_NAME}.%(ext)s`)
  assert.equal(val(buildArgs({ ...base, folder: '/tmp/o///', options: opts() }), '-o'), `/tmp/o/YouTube/${FILE_NAME}.%(ext)s`)
})

test('batch args: one video per process', () => {
  const site = 'https://www.youtube.com/playlist?list=1'
  const a = args({}, { batch: { title: 'My: Mix/Vol 2', index: 5, siteUrl: site } })
  assert.ok(has(a, '--no-playlist')); assert.ok(!has(a, '--yes-playlist')); assert.ok(!has(a, '--playlist-items')); assert.ok(!has(a, '--ignore-errors'))
  assert.equal(val(a, '-o'), `/tmp/o/YouTube/My Mix Vol 2/005 - ${FILE_NAME}.%(ext)s`, 'position is written into the name')
  assert.equal(a.at(-1), base.url); assert.equal(a.at(-2), '--')
  assert.equal(val(args({}, { batch: { title: '100% Hits', index: 120, siteUrl: site } }), '-o'), `/tmp/o/YouTube/100 Hits/120 - ${FILE_NAME}.%(ext)s`)
  assert.equal(val(args({}, { batch: { title: 'P', index: 1234, siteUrl: site } }), '-o'), `/tmp/o/YouTube/P/1234 - ${FILE_NAME}.%(ext)s`)
  // without a link for the video: take this position from the list
  const v = args({}, { url: site, batch: { title: 'P', index: 7, siteUrl: site, viaPlaylist: true } })
  assert.ok(has(v, '--yes-playlist') && !has(v, '--no-playlist')); assert.equal(val(v, '--playlist-items'), '7'); assert.equal(v.at(-1), site)
  // the site folder follows the list link, not the video link
  assert.equal(val(args({}, { url: 'https://cdn.other.com/v/1', batch: { title: 'P', index: 2, siteUrl: 'https://www.ted.com/playlists/1' } }), '-o'), `/tmp/o/Ted/P/002 - ${FILE_NAME}.%(ext)s`)
  const all = args({ quality: 'audio', audioFormat: 'm4a', extras: true, from: '0:01', to: '0:09' }, { batch: { title: 'P', index: 1, siteUrl: site } })
  assert.ok(has(all, '-x') && has(all, '--download-sections'))
  assert.ok(has(args({}, { resume: true }), '--continue') && !has(args(), '--continue'))
  assert.ok(args({}, { nodePath: '/n/node', jsRuntimeSupported: true }).join(' ').includes('--js-runtimes node:/n/node'))
  assert.ok(!args({}, { nodePath: '/n/node', jsRuntimeSupported: false }).includes('--js-runtimes'))
})

test('folder names', () => {
  assert.equal(safeFolderName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j')
  assert.equal(safeFolderName('...hidden.. '), 'hidden')
  assert.ok(!safeFolderName('../../etc').includes('/') && !safeFolderName('..').startsWith('.'))
  assert.equal(safeFolderName(''), 'Playlist'); assert.equal(safeFolderName('///'), 'Playlist')
  assert.equal(safeFolderName('x'.repeat(200)).length, 80)
})

test('options normalizing', () => {
  assert.deepEqual(normalizeOptions(undefined), DEFAULT_OPTIONS)
  assert.deepEqual(normalizeOptions({ quality: 'nope', videoFormat: 'avi', subs: 5, sponsor: 'yes' }), DEFAULT_OPTIONS)
  assert.equal(normalizeOptions({ quality: '4k', videoFormat: 'mkv', audioFormat: 'flac', subs: 'embed', extras: true }).audioFormat, 'flac')
  assert.equal(normalizeOptions({ from: ' 0:05 ' }).from, '0:05')
  assert.equal(normalizeOptions({ quality: '1080' }).quality, '1080')
})

test('probe args and parsing', () => {
  const a = buildProbeArgs('https://x.y/p')
  assert.ok(has(a, '--flat-playlist') && has(a, '-J')); assert.equal(a.at(-1), 'https://x.y/p'); assert.equal(a.at(-2), '--')
  const v = parseProbe({ _type: 'video', title: 'T', thumbnail: 'https://t', extractor_key: 'Dailymotion', webpage_url_domain: 'dailymotion.com' }, 'https://x')
  assert.deepEqual(v, { kind: 'video', title: 'T', thumbnail: 'https://t', site: 'Dailymotion', domain: 'dailymotion.com', duration: null, sizes: {}, maxHeight: null })
  const p = parseProbe({ _type: 'playlist', title: 'List', extractor_key: 'YoutubeTab', webpage_url_domain: 'youtube.com', thumbnails: [{ url: 'https://p' }],
    entries: [{ id: 'a', title: 'A', duration: 61, thumbnails: [{ url: 'https://a1' }, { url: 'https://a2' }] }, null, { id: 'c', title: null, duration: null }] }, 'https://www.youtube.com/playlist?list=1')
  assert.equal(p.kind, 'playlist'); assert.equal(p.site, 'Youtube'); assert.equal(p.domain, 'youtube.com'); assert.equal(p.thumbnail, 'https://p')
  assert.deepEqual(p.items.map((i) => i.index), [1, 3]); assert.equal(p.items[0].thumbnail, 'https://a2'); assert.equal(p.items[1].title, 'c')
  const ch = parseProbe({ _type: 'playlist', title: 'Chan', entries: [{ _type: 'playlist', title: 'Videos', entries: [{ id: '1', title: 'One' }, { id: '2', title: 'Two' }] }] }, 'https://www.youtube.com/@x')
  assert.equal(ch.items.length, 2); assert.equal(ch.domain, 'youtube.com')
  assert.equal(p.items[0].url, 'https://www.youtube.com/watch?v=a', 'YouTube link built from the id')
  assert.equal(ch.items[1].url, 'https://www.youtube.com/watch?v=2')
  const o = parseProbe({ _type: 'playlist', title: 'L', webpage_url_domain: 'ted.com', entries: [{ id: '1', url: 'https://www.ted.com/talks/a' }, { id: '2', url: 'relative/b' }, { id: '3', webpage_url: 'https://www.ted.com/talks/c' }] }, 'https://www.ted.com/playlists/1')
  assert.deepEqual(o.items.map((i) => i.url), ['https://www.ted.com/talks/a', '', 'https://www.ted.com/talks/c'], 'own link when there is one, empty when it cannot be known')
  assert.equal(formatDuration(61), '1:01'); assert.equal(formatDuration(3725), '1:02:05'); assert.equal(formatDuration(null), '')
})

test('queue', () => {
  assert.deepEqual(pickToStart(['waiting', 'waiting', 'waiting', 'waiting'], 3), [0, 1, 2])
  assert.deepEqual(pickToStart(['running', 'running', 'running', 'waiting'], 3), [])
  assert.deepEqual(pickToStart(['done', 'running', 'waiting', 'paused', 'waiting'], 2), [2])
  assert.deepEqual(pickToStart([], 3), [])
  assert.equal(clampParallel(undefined), 3); assert.equal(clampParallel(0), 1); assert.equal(clampParallel(99), 10); assert.equal(clampParallel(4.4), 4)
})

test('batch item commands', () => {
  const all = ['waiting', 'running', 'paused', 'done', 'error', 'cancelled']
  const r = (cmd) => all.map((st) => itemNext(st, cmd))
  assert.deepEqual(r('pause'), ['paused', 'paused', null, null, null, null])
  assert.deepEqual(r('resume'), [null, null, 'waiting', null, null, null])
  assert.deepEqual(r('retry'), [null, null, null, null, 'waiting', 'waiting'])
  assert.deepEqual(r('cancel'), ['cancelled', 'cancelled', 'cancelled', null, null, null])
  assert.deepEqual(r('remove'), all.map(() => 'removed'))
})

test('batch state from its items', () => {
  assert.equal(groupState([]), null)
  assert.equal(groupState(['done', 'running', 'waiting']), 'running')
  assert.equal(groupState(['done', 'waiting', 'paused']), 'waiting')
  assert.equal(groupState(['done', 'paused', 'error']), 'paused')
  assert.equal(groupState(['done', 'error', 'cancelled']), 'done')
  assert.equal(groupState(['error', 'cancelled']), 'error')
  assert.equal(groupState(['cancelled', 'cancelled']), 'cancelled')
  assert.equal(groupState(['error']), 'error')
})

test('items count against the global limit, in list order', () => {
  // Flat list of every process: a single video, then a batch of 4, then another single.
  const st = ['running', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting']
  assert.deepEqual(pickToStart(st, 3), [1, 2])
  assert.deepEqual(pickToStart(['running', 'running', 'running', 'waiting', 'waiting'], 3), [])
  assert.deepEqual(pickToStart(['paused', 'waiting', 'done', 'waiting', 'error', 'waiting'], 2), [1, 3])
  assert.deepEqual(pickToStart(['waiting', 'waiting', 'waiting'], 1), [0], 'limit 1 starts the first item')
})

test('batch rows are sorted: running, paused, waiting, failed or cancelled, done', () => {
  const rows = ['done', 'waiting', 'error', 'running', 'paused', 'cancelled', 'waiting', 'running'].map((status, i) => ({ index: i + 1, status }))
  assert.deepEqual(sortRows(rows).map((r) => `${r.index}${r.status[0]}`), ['4r', '8r', '5p', '2w', '7w', '3e', '6c', '1d'])
  assert.equal(rows[0].index, 1, 'input is not changed')
})

test('speed and time parsing', () => {
  assert.equal(parseSpeed('1.00MiB/s'), 1048576); assert.equal(parseSpeed('512.00KiB/s'), 524288); assert.equal(parseSpeed('2MB/s'), 2e6)
  assert.equal(parseSpeed(''), 0); assert.equal(parseSpeed('Unknown B/s'), 0)
  assert.equal(formatSpeed(2.5 * 1048576), '2.6 MB/s'); assert.equal(formatSpeed(300 * 1024), '307 KB/s'); assert.equal(formatSpeed(0), '')
  assert.equal(parseEta('00:12'), 12); assert.equal(parseEta('01:02:03'), 3723); assert.equal(parseEta(''), null); assert.equal(parseEta('Unknown'), null)
})

test('batch summary', () => {
  const it = (status, percent = 0, speed = '', eta = '') => ({ status, percent, speed, eta })
  const s = summarize([it('done', 100), it('running', 50, '1.00MiB/s', '00:10'), it('running', 25, '1.00MiB/s', '00:30'), it('error'), it('cancelled'), it('waiting')])
  assert.deepEqual([s.total, s.done, s.running, s.waiting, s.failed, s.cancelled, s.paused], [6, 1, 2, 1, 1, 1, 0])
  assert.equal(s.percent, (100 + 50 + 25 + 0) / 4, 'failed and cancelled videos are left out')
  assert.equal(s.speed, 2 * 1048576); assert.equal(s.etaSec, null, 'no time left while a video waits')
  assert.equal(summaryText(s), '1 of 6 done · 2 downloading · 1 waiting · 1 failed · 1 cancelled')
  const t = summarize([it('done', 100), it('running', 50, '1.00MiB/s', '00:10'), it('running', 25, '', '01:00'), it('paused', 10)])
  assert.equal(t.etaSec, 60); assert.equal(summaryText(t), '1 of 4 done · 2 downloading · 1 paused')
  assert.equal(summaryText(summarize([it('done', 100), it('done', 100)])), '2 of 2 done')
  assert.equal(summarize([it('done', 100), it('done', 100)]).percent, 100)
  assert.equal(summarize([it('error'), it('cancelled')]).percent, 0)
  assert.equal(summaryText(summarize([it('error'), it('cancelled')])), '0 of 2 done · 1 failed · 1 cancelled')
  assert.equal(summaryText(summarize([])), '0 of 0 done')
})

// ---------------- part 2 ----------------
test('cookies arg', () => {
  assert.deepEqual(cookiesArgs('off'), []); assert.deepEqual(cookiesArgs(undefined), [])
  for (const b of ['safari', 'chrome', 'firefox', 'brave', 'edge']) assert.deepEqual(cookiesArgs(b), ['--cookies-from-browser', b])
  assert.deepEqual(cookiesArgs('opera; rm -rf'), [], 'unknown browser is ignored')
  assert.equal(normalizeBrowser('nope'), 'off')
  const a = args({}, { browser: 'safari' })
  assert.equal(val(a, '--cookies-from-browser'), 'safari')
  assert.ok(!has(args(), '--cookies-from-browser') && !has(args({}, { browser: 'off' }), '--cookies-from-browser'))
  assert.equal(val(buildProbeArgs('https://x.y/p', undefined, false, 'chrome'), '--cookies-from-browser'), 'chrome', 'sign-in also used when probing')
  assert.ok(!has(buildProbeArgs('https://x.y/p'), '--cookies-from-browser'))
  assert.equal(buildProbeArgs('https://x.y/p', undefined, false, 'chrome').at(-1), 'https://x.y/p')
})

test('cookie failures map to plain messages', () => {
  const sf = cookieProblem("ERROR: PermissionError: [Errno 1] Operation not permitted: '/Users/a/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'", 'safari')
  assert.match(sf.message, /Safari needs Full Disk Access/); assert.match(sf.message, /Privacy and Security/); assert.equal(sf.fix, 'fulldisk')
  assert.equal(errorFix('Operation not permitted Cookies.binarycookies', 'safari'), 'fulldisk')
  assert.match(friendlyError('ERROR: could not find chrome cookies database in "/x"', 'chrome'), /Could not find Chrome/)
  assert.match(friendlyError('ERROR: failed to decrypt keychain', 'chrome'), /Keychain/)
  // Real yt-dlp texts on Windows.
  for (const t of ['ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info', 'ERROR: Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927  for more info'])
    assert.match(friendlyError(t, 'edge'), /^Windows does not let this app read Edge sign-in\. .*Firefox/)
  assert.equal(cookieProblem('Operation not permitted', 'off'), null)
  assert.equal(cookieProblem('Operation not permitted', undefined), null)
  assert.equal(errorFix('ERROR: Video unavailable', 'safari'), '')
  assert.match(friendlyError('ERROR: Sign in to confirm', 'firefox'), /signed in on Firefox/)
  for (const m of [sf.message, friendlyError('ERROR: could not find brave cookies database in "/Users/a/b"', 'brave')]) assert.ok(!/ERROR|Traceback|\/Users/.test(m), m)
})

test('speed limit arg', () => {
  assert.deepEqual(speedArgs(0), []); assert.deepEqual(speedArgs(undefined), [])
  assert.deepEqual(speedArgs(1), ['--limit-rate', '1M']); assert.deepEqual(speedArgs(50), ['--limit-rate', '50M'])
  assert.deepEqual(speedArgs(7), [], 'only the listed speeds')
  assert.equal(normalizeSpeed('5'), 0); assert.equal(normalizeSpeed(10), 10)
  assert.equal(val(args({}, { speedLimit: 5 }), '--limit-rate'), '5M')
  assert.ok(!has(args(), '--limit-rate'))
})

test('live args', () => {
  const yt = 'https://www.youtube.com/watch?v=x'
  assert.deepEqual(liveArgs(yt, false, false), [])
  assert.deepEqual(liveArgs(yt, true, false), ['--live-from-start'])
  assert.deepEqual(liveArgs('https://twitch.tv/x', true, false), [], 'from start is YouTube only')
  assert.deepEqual(liveArgs(yt, false, true), ['--wait-for-video', '60'])
  assert.deepEqual(liveArgs('https://twitch.tv/x', false, true), ['--wait-for-video', '60'])
  assert.ok(has(args({ liveFromStart: true }, { live: {} }), '--live-from-start'))
  assert.ok(!has(args({ liveFromStart: true }), '--live-from-start'), 'only for live jobs')
  assert.equal(val(args({}, { live: { wait: true } }), '--wait-for-video'), '60')
  assert.equal(normalizeOptions({ liveFromStart: true }).liveFromStart, true); assert.equal(normalizeOptions({ liveFromStart: 'yes' }).liveFromStart, false)
  assert.equal(liveKind({ is_live: true }), 'live'); assert.equal(liveKind({ live_status: 'is_live' }), 'live')
  assert.equal(liveKind({ is_upcoming: true }), 'upcoming'); assert.equal(liveKind({ live_status: 'is_upcoming' }), 'upcoming')
  assert.equal(liveKind({ live_status: 'not_live' }), ''); assert.equal(liveKind({}), '')
  assert.equal(parseProbe({ title: 'T', is_live: true }, 'https://x').live, 'live')
  assert.equal(parseProbe({ title: 'T', live_status: 'is_upcoming' }, 'https://x').live, 'upcoming')
  assert.equal('live' in parseProbe({ title: 'T' }, 'https://x'), false)
  assert.equal(formatElapsed(15), '0:15'); assert.equal(formatElapsed(3725), '1:02:05'); assert.equal(formatBytes(0), '0 MB'); assert.equal(formatBytes(2_500_000), '2.5 MB')
  assert.equal(qualityLabel({ quality: '720', videoFormat: 'mp4', audioFormat: 'mp3' }), '720p MP4'); assert.equal(qualityLabel({ quality: 'audio', videoFormat: 'mp4', audioFormat: 'flac' }), 'Audio FLAC')
  assert.equal(clampParallel(9, 3, 5), 5); assert.equal(clampParallel(0, 3, 5), 1)
})

const entry = (i, p = {}) => ({ id: `id${i}`, title: `Title ${i}`, url: `https://www.youtube.com/watch?v=${i}`, site: 'Youtube', domain: 'youtube.com', thumbnail: '', path: `/d/${i}.mp4`, size: i, date: i, quality: '720p MP4', status: 'done', ...p })
test('history store', () => {
  let l = []
  for (let i = 1; i <= 5; i++) l = addEntry(l, entry(i))
  assert.deepEqual(l.map((e) => e.id), ['id5', 'id4', 'id3', 'id2', 'id1'], 'newest first')
  assert.equal(addEntry(l, entry(3, { title: 'Again' })).length, 5, 'same id replaces')
  assert.equal(addEntry(l, entry(1), 3).length, 3, 'cap applies'); assert.equal(addEntry(l, entry(9), 3)[0].id, 'id9')
  assert.deepEqual(addEntry(l, entry(9), 3).map((e) => e.id), ['id9', 'id5', 'id4'], 'oldest dropped')
  let big = []
  for (let i = 0; i < HISTORY_CAP + 50; i++) big = addEntry(big, entry(i))
  assert.equal(big.length, 2000); assert.equal(big[0].id, `id${HISTORY_CAP + 49}`)
  assert.equal(searchHistory(l, 'title 3').length, 1); assert.equal(searchHistory(l, 'YOUTUBE').length, 5); assert.equal(searchHistory(l, 'v=2').length, 1)
  assert.equal(searchHistory(l, 'nothing here').length, 0); assert.equal(searchHistory(l, '  ').length, 5)
  assert.deepEqual(removeEntry(l, 'id3').map((e) => e.id), ['id5', 'id4', 'id2', 'id1'])
  assert.equal(parseHistory('not json').length, 0); assert.equal(parseHistory('{"a":1}').length, 0)
  assert.equal(parseHistory(JSON.stringify([entry(1), { nope: 1 }, null, 5])).length, 1)
  assert.equal(parseHistory(JSON.stringify([entry(1, { status: 'weird' })]))[0].status, 'done')
})

test('history file is written atomically', () => {
  const d = mkdtempSync(join(tmpdir(), 'vd-hist-'))
  try {
    const f = join(d, 'history.json')
    assert.deepEqual(loadHistory(f), [])
    writeJsonAtomic(f, [entry(1), entry(2)])
    assert.deepEqual(readdirSync(d), ['history.json'], 'no temp file left behind')
    assert.equal(loadHistory(f).length, 2)
    writeJsonAtomic(f, [entry(7)])
    assert.deepEqual(loadHistory(f).map((e) => e.id), ['id7']); assert.deepEqual(readdirSync(d), ['history.json'])
    // a failed write keeps the old file and leaves no temp file
    assert.throws(() => writeJsonAtomic(join(d, 'missing-dir', 'x.json'), []))
    assert.deepEqual(readdirSync(d), ['history.json']); assert.equal(loadHistory(f).length, 1)
    writeFileSync(f, '{broken'); assert.deepEqual(loadHistory(f), [], 'a broken file reads as empty')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('clipboard link detection', () => {
  assert.equal(findLink('https://youtu.be/abc'), 'https://youtu.be/abc'); assert.equal(findLink('  http://a.b/c?d=1 \n'), 'http://a.b/c?d=1')
  for (const bad of ['', 'hello', 'ftp://a.b/c', 'file:///etc/passwd', 'javascript:alert(1)', 'see https://a.b/c now', 'https://a.b/c\nhttps://d.e', 'www.youtube.com/x', 5, null, undefined, 'https://' + 'a'.repeat(3000)])
    assert.equal(findLink(bad), null, String(bad).slice(0, 30))
  assert.equal(domainOf('https://www.youtube.com/watch?v=1'), 'youtube.com'); assert.equal(domainOf('nope'), '')
  const L = 'https://youtu.be/abc'
  const o = (p) => shouldOfferLink({ enabled: true, clipboard: L, inList: [], dismissed: [], field: '', ...p })
  assert.equal(o(), L); assert.equal(o({ enabled: false }), null)
  assert.equal(o({ inList: [L] }), null, 'already in the list'); assert.equal(o({ dismissed: new Set([L]) }), null, 'dismissed')
  assert.equal(o({ field: ` ${L} ` }), null, 'already in the field'); assert.equal(o({ clipboard: 'some text' }), null)
  assert.equal(o({ inList: ['https://other'], dismissed: ['https://x'] }), L)
})

test('dropped links, .webloc and .url files', () => {
  const plist = '<?xml version="1.0"?><plist version="1.0"><dict><key>URL</key><string>https://www.youtube.com/watch?v=a&amp;t=5</string></dict></plist>'
  assert.equal(parseWebloc(plist), 'https://www.youtube.com/watch?v=a&t=5'); assert.equal(parseWebloc('<key>URL</key><string>javascript:1</string>'), null); assert.equal(parseWebloc('x'), null)
  assert.equal(parseUrlFile('[InternetShortcut]\r\nURL=https://a.b/c\r\n'), 'https://a.b/c'); assert.equal(parseUrlFile('[InternetShortcut]'), null)
  assert.equal(linkFromDrop({ uriList: '# comment\r\nhttps://a.b/1\r\nhttps://a.b/2' }), 'https://a.b/1')
  assert.equal(linkFromDrop({ text: 'https://a.b/t' }), 'https://a.b/t'); assert.equal(linkFromDrop({ text: 'just words' }), null)
  assert.equal(linkFromDrop({ fileName: 'Clip.webloc', fileText: plist }), 'https://www.youtube.com/watch?v=a&t=5')
  assert.equal(linkFromDrop({ fileName: 'x.url', fileText: 'URL=https://a.b/u' }), 'https://a.b/u')
  assert.equal(linkFromDrop({ fileName: 'x.txt', fileText: 'nothing' }), null)
  assert.equal(linkFromDrop({ uriList: 'file:///Users/a/x.mp4' }), null)
})

test('update checksum verification', () => {
  const data = new TextEncoder().encode('pretend this is yt-dlp_macos')
  const good = sha256(data)
  assert.equal(good.length, 64)
  const sums = `${'0'.repeat(64)}  yt-dlp\n${good}  yt-dlp_macos\n${'f'.repeat(64)} *yt-dlp.exe\n`
  assert.equal(parseSums(sums).get('yt-dlp_macos'), good); assert.equal(parseSums(sums).get('yt-dlp.exe'), 'f'.repeat(64))
  assert.equal(verifyChecksum(data, sums, 'yt-dlp_macos'), true, 'good hash')
  assert.equal(verifyChecksum(new TextEncoder().encode('tampered'), sums, 'yt-dlp_macos'), false, 'bad hash')
  assert.equal(verifyChecksum(data, sums, 'yt-dlp_linux'), false, 'name not in file')
  assert.equal(verifyChecksum(data, '', 'yt-dlp_macos'), false, 'empty sums file')
  assert.equal(verifyChecksum(data, `${good.toUpperCase()}  yt-dlp_macos`, 'yt-dlp_macos'), true, 'upper case hash is fine')
  assert.equal(verifyChecksum(data, `${good.slice(0, 63)}  yt-dlp_macos`, 'yt-dlp_macos'), false, 'short hash line is ignored')
})

test('update release assets, timing and idle rule', () => {
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/'
  const rel = { tag_name: '2026.12.06', assets: [{ name: 'yt-dlp_macos', browser_download_url: base + 'yt-dlp_macos' }, { name: 'SHA2-256SUMS', browser_download_url: base + 'SHA2-256SUMS' }] }
  assert.deepEqual(pickAssets(rel, 'darwin'), { tag: '2026.12.06', binUrl: base + 'yt-dlp_macos', sumsUrl: base + 'SHA2-256SUMS' })
  assert.equal(pickAssets({ ...rel, assets: [rel.assets[0]] }, 'darwin'), null, 'needs the sums file')
  assert.equal(pickAssets({ ...rel, assets: [{ ...rel.assets[0], browser_download_url: 'https://evil.example/yt-dlp_macos' }, rel.assets[1]] }, 'darwin'), null, 'only official GitHub urls')
  assert.equal(pickAssets({ ...rel, assets: [{ ...rel.assets[0], browser_download_url: 'https://github.com/other/repo/releases/download/1/yt-dlp_macos' }, rel.assets[1]] }, 'darwin'), null)
  assert.equal(pickAssets(null, 'darwin'), null); assert.equal(pickAssets({ tag_name: '', assets: rel.assets }, 'darwin'), null)
  assert.ok(sameVersion('2026.12.06', '2026.12.06') && !sameVersion('2026.11.01', '2026.12.06') && !sameVersion('', '2026.12.06'))
  const now = 10 * DAY
  assert.equal(shouldAutoCheck({ now, last: 0, auto: false, hasAppTool: false }), true, 'first run')
  assert.equal(shouldAutoCheck({ now, last: now - 1000, auto: true, hasAppTool: true }), false, 'checked just now')
  assert.equal(shouldAutoCheck({ now, last: now - DAY - 1, auto: true, hasAppTool: true }), true, 'a day passed')
  assert.equal(shouldAutoCheck({ now, last: 0, auto: false, hasAppTool: true }), false, 'auto off')
  assert.equal(canInstallNow(['done', 'paused', 'error']), true); assert.equal(canInstallNow([]), true)
  assert.equal(canInstallNow(['done', 'running']), false); assert.equal(canInstallNow(['waiting']), false)
})

test('tool selection order', async () => {
  const c = toolCandidates('/ud', 'darwin')
  assert.deepEqual(c.map((x) => x.path), ['/ud/bin/yt-dlp', '/opt/homebrew/bin/yt-dlp', '/usr/local/bin/yt-dlp'])
  const all = () => true, v = (p) => `v:${p}`
  assert.equal((await selectTool(c, all, v)).path, '/ud/bin/yt-dlp'); assert.equal((await selectTool(c, all, v)).source, 'app')
  assert.equal((await selectTool(c, (p) => !p.startsWith('/ud'), v)).path, '/opt/homebrew/bin/yt-dlp', 'app copy missing')
  assert.equal((await selectTool(c, all, (p) => (p.startsWith('/ud') ? null : '1.0'))).path, '/opt/homebrew/bin/yt-dlp', 'app copy does not run')
  assert.equal((await selectTool(c, (p) => p === '/usr/local/bin/yt-dlp', v)).path, '/usr/local/bin/yt-dlp')
  assert.equal((await selectTool(c, (p) => p === '/usr/local/bin/yt-dlp', v)).source, 'system')
  assert.equal(await selectTool(c, () => false, v), null); assert.equal(await selectTool(c, all, () => null), null)
  assert.equal((await selectTool(c, all, async (p) => (p.startsWith('/ud') ? '2026.12.06' : null))).version, '2026.12.06', 'async check')
})

test('platform: tool candidates', () => {
  assert.deepEqual(toolCandidates('/ud', 'darwin').map((x) => x.path), ['/ud/bin/yt-dlp', '/opt/homebrew/bin/yt-dlp', '/usr/local/bin/yt-dlp'], 'Mac unchanged')
  const w = ytdlpCandidates('C:\\ud', 'win32', 'C:\\app\\resources')
  assert.deepEqual(w.map((x) => x.path), ['C:\\ud\\bin\\yt-dlp.exe', 'C:\\app\\resources\\bin\\yt-dlp.exe'])
  assert.deepEqual(w.map((x) => x.source), ['app', 'system'])
  assert.deepEqual(toolPaths('ffmpeg', 'win32', 'C:\\app\\resources'), ['C:\\app\\resources\\bin\\ffmpeg.exe'])
  assert.deepEqual(toolPaths('ffmpeg', 'darwin'), ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'])
  assert.deepEqual(toolPaths('node', 'win32', ''), [], 'no resources path, no guess')
})

test('platform: updater asset and install name', async () => {
  assert.equal(ytdlpAsset('darwin'), 'yt-dlp_macos'); assert.equal(ytdlpAsset('win32'), 'yt-dlp.exe')
  assert.equal(ytdlpInstallName('darwin'), 'yt-dlp'); assert.equal(ytdlpInstallName('win32'), 'yt-dlp.exe')
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/'
  const rel = { tag_name: '2026.12.06', assets: ['yt-dlp_macos', 'yt-dlp.exe', 'SHA2-256SUMS'].map((name) => ({ name, browser_download_url: base + name })) }
  assert.equal(pickAssets(rel, 'win32').binUrl, base + 'yt-dlp.exe')
  assert.equal(pickAssets(rel, 'darwin').binUrl, base + 'yt-dlp_macos')
  assert.equal(pickAssets({ ...rel, assets: [rel.assets[0], rel.assets[2]] }, 'win32'), null, 'no Windows file')
})

test('platform: kill and spawn per system', () => {
  assert.deepEqual(killPlan(42, 'win32'), { kind: 'taskkill', cmd: 'taskkill', args: ['/pid', '42', '/T', '/F'] })
  assert.deepEqual(killPlan(42, 'win32', 'SIGINT'), { kind: 'taskkill', cmd: 'taskkill', args: ['/pid', '42', '/T', '/F'] }, 'no gentle stop on Windows')
  assert.deepEqual(killPlan(42, 'darwin'), { kind: 'signal', pid: -42, sig: 'SIGTERM' })
  assert.deepEqual(killPlan(42, 'darwin', 'SIGINT'), { kind: 'signal', pid: -42, sig: 'SIGINT' })
  assert.deepEqual(spawnOptions('win32'), { windowsHide: true }); assert.deepEqual(spawnOptions('darwin'), { detached: true })
})

test('platform: JavaScript runtime', () => {
  assert.deepEqual(jsRuntime('win32', 'C:\\app\\Haho.exe', 'C:\\node.exe'), { path: 'C:\\app\\Haho.exe', electronAsNode: true }, 'Windows always uses Electron')
  assert.deepEqual(jsRuntime('win32', 'C:\\app\\Haho.exe'), { path: 'C:\\app\\Haho.exe', electronAsNode: true })
  assert.deepEqual(jsRuntime('darwin', '/E', '/opt/homebrew/bin/node'), { path: '/opt/homebrew/bin/node', electronAsNode: false }, 'Mac keeps Homebrew node')
  assert.deepEqual(jsRuntime('darwin', '/E'), { path: '/E', electronAsNode: true }, 'Mac falls back to Electron')
  assert.equal(runtimeEnv({ A: '1' }, true).ELECTRON_RUN_AS_NODE, '1'); assert.equal(runtimeEnv({ A: '1' }, true).A, '1')
  assert.equal(runtimeEnv({ A: '1' }, false).ELECTRON_RUN_AS_NODE, undefined)
})

test('platform: texts and lists', () => {
  assert.match(missingToolsMessage('darwin'), /Homebrew/)
  assert.equal(missingToolsMessage('win32'), 'yt-dlp or ffmpeg is missing. Reinstall Haho Video Downloader.')
  assert.ok(!/Homebrew/.test(missingToolsMessage('win32')))
  const list = ['off', 'safari', 'chrome', 'firefox'].map((id) => ({ id }))
  assert.deepEqual(browserOptions(list, 'win32').map((b) => b.id), ['off', 'chrome', 'firefox'])
  assert.deepEqual(browserOptions(list, 'darwin').map((b) => b.id), ['off', 'safari', 'chrome', 'firefox'])
  assert.equal(effectiveBrowser('safari', 'win32'), 'off'); assert.equal(effectiveBrowser('safari', 'darwin'), 'safari'); assert.equal(effectiveBrowser('chrome', 'win32'), 'chrome')
  assert.equal(revealLabel('win32'), 'Show in File Explorer'); assert.equal(revealLabel('darwin'), 'Show in Finder')
  assert.match(WIN_BROWSER_HINT, /Firefox works best on Windows/)
})

test('platform: Windows reserved folder names', () => {
  for (const n of ['CON', 'con', 'PRN', 'Aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'CON.txt', 'nul.tar.gz']) assert.equal(safeFolderName(n), n + '_', n)
  for (const n of ['COM0', 'CONSOLE', 'Console', 'LPT10', 'my con', 'Playlist']) assert.equal(safeFolderName(n), n, n)
  assert.equal(avoidReserved('NUL'), 'NUL_')
  assert.equal(siteFolderName('https://con.com/x'), 'Con_'); assert.equal(siteFolderName('https://www.aux.tv/x'), 'Aux_')
  assert.equal(siteFolderName('https://youtube.com/x'), 'YouTube')
  assert.equal(safeFolderName('Nice show. '), 'Nice show'); assert.equal(safeFolderName('end.'), 'end')
  assert.ok(!/[. ]$/.test(safeFolderName('aux. ')))
})

test('output path accepts a Windows folder', () => {
  const a = buildArgs({ url: 'https://vimeo.com/1', options: DEFAULT_OPTIONS, folder: 'C:\\Users\\a\\Downloads\\', ffmpeg: 'C:\\f.exe' })
  assert.equal(a[a.indexOf('-o') + 1], `C:\\Users\\a\\Downloads/Vimeo/${FILE_NAME}.%(ext)s`)
})

test('salvage after a hard stop (Windows only)', () => {
  const fn = 'C:\\Rec\\YouTube\\Live show.mp4'
  const files = ['Live show.mp4.part', 'Live show.mp4.ytdl', 'Live show.f299.mp4.part', 'Live show.f140.mp4.part-Frag3', 'Live show 2.mp4.part', 'Other.mp4.part', 'Live show.mp4', 'Live show.temp.mp4']
  const sizes = { 'Live show.mp4.part': 500, 'Live show.f299.mp4.part': 900, 'Live show.mp4.ytdl': 10, 'Live show.f140.mp4.part-Frag3': 5, 'Live show 2.mp4.part': 99999, 'Other.mp4.part': 99999, 'Live show.mp4': 1, 'Live show.temp.mp4': 7 }
  // Mac and Linux: no plan, nothing changes.
  assert.equal(salvagePlan(files, sizes, fn, 'mp4', 'darwin'), null)
  assert.equal(salvagePlan(files, sizes, fn, 'mp4', 'linux'), null)
  const p = salvagePlan(files, sizes, fn, 'mp4', 'win32')
  assert.equal(p.finalName, 'Live show.mp4')
  assert.deepEqual(p.inputs, ['Live show.f299.mp4.part', 'Live show.mp4.part'])
  assert.deepEqual([...p.junk].sort(), ['Live show.f140.mp4.part-Frag3', 'Live show.f299.mp4.part', 'Live show.mp4.part', 'Live show.mp4.ytdl', 'Live show.temp.mp4'].sort())
  assert.ok(!p.junk.includes('Live show 2.mp4.part') && !p.junk.includes('Other.mp4.part') && !p.junk.includes('Live show.mp4'))
  // Two parts: first try all streams together, then the largest single part.
  assert.equal(p.attempts.length, 2)
  assert.deepEqual(p.attempts[0], ['-hide_banner', '-y', '-i', 'Live show.f299.mp4.part', '-i', 'Live show.mp4.part', '-map', '0', '-map', '1', '-c', 'copy', 'Live show.mp4'])
  assert.deepEqual(p.attempts[1], ['-hide_banner', '-y', '-i', 'Live show.f299.mp4.part', '-c', 'copy', 'Live show.mp4'])
  // One part: one attempt. Container decides the final extension.
  const one = salvagePlan(['a.mp4.part'], { 'a.mp4.part': 3 }, 'a.mp4', 'mkv', 'win32')
  assert.equal(one.finalName, 'a.mkv'); assert.equal(one.attempts.length, 1)
  assert.deepEqual(salvageArgs(['x.part'], 'x.mp4', false), ['-hide_banner', '-y', '-i', 'x.part', '-c', 'copy', 'x.mp4'])
  // Nothing to salvage: empty or missing parts.
  assert.equal(salvagePlan(['a.mp4.part'], { 'a.mp4.part': 0 }, 'a.mp4', 'mp4', 'win32'), null)
  assert.equal(salvagePlan([], {}, 'a.mp4', 'mp4', 'win32'), null)
  assert.equal(salvagePlan(['a.mp4.part'], { 'a.mp4.part': 3 }, '', 'mp4', 'win32'), null)
  assert.equal(salvageFinalName('/x/y/Name (1).webm', 'mp4'), 'Name (1).mp4')
  assert.ok(isJobPartial('Odd [x](1).mp4.part', 'Odd [x](1).mp4') && !isJobPartial('Odd [x](1).mp4', 'Odd [x](1).mp4'))
})

test('plain units for speed and size', () => {
  assert.equal(formatRate(1.0e6), '1.0 MB/s'); assert.equal(formatRate(350_000), '350 KB/s'); assert.equal(formatRate(2.5e9), '2.5 GB/s'); assert.equal(formatRate(0), ''); assert.equal(formatRate(NaN), '')
  assert.equal(displaySpeed('1.00MiB/s'), '1.0 MB/s'); assert.equal(displaySpeed('512.00KiB/s'), '524 KB/s'); assert.equal(displaySpeed('2MB/s'), '2.0 MB/s')
  assert.equal(displaySpeed('Unknown B/s'), ''); assert.equal(displaySpeed(''), '')
  assert.ok(!/iB/.test(displaySpeed('3.40GiB/s')))
  assert.equal(formatBytes(84_000_000), '84 MB'); assert.equal(formatBytes(1_234_000_000), '1.2 GB'); assert.equal(formatBytes(950_000), '950 KB')
})

test('estimateSizes: best video up to the height plus best audio', () => {
  const f = [
    { vcodec: 'avc1', acodec: 'none', height: 2160, filesize: 400e6 },
    { vcodec: 'vp9', acodec: 'none', height: 2160, filesize: 300e6 },
    { vcodec: 'avc1', acodec: 'none', height: 1080, filesize_approx: 80e6 },
    { vcodec: 'avc1', acodec: 'none', height: 720, filesize: 40e6 },
    { vcodec: 'none', acodec: 'opus', filesize: 3e6 }, { vcodec: 'none', acodec: 'mp4a', filesize: 4e6 },
    { vcodec: 'avc1', acodec: 'mp4a', height: 360, filesize: 15e6 }
  ]
  assert.deepEqual(estimateSizes(f), { best: 404e6, '4k': 404e6, '1080': 84e6, '720': 44e6, audio: 4e6 })
  // No audio size known: video-only qualities have no estimate, audio is left out.
  assert.deepEqual(estimateSizes([{ vcodec: 'avc1', acodec: 'none', height: 720, filesize: 40e6 }]), {})
  // A combined format needs no audio. Nothing at or below a height means no size there.
  assert.deepEqual(estimateSizes([{ vcodec: 'avc1', acodec: 'mp4a', height: 360, filesize: 15e6 }]), { best: 15e6, '4k': 15e6, '1080': 15e6, '720': 15e6 })
  assert.deepEqual(estimateSizes([{ vcodec: 'avc1', acodec: 'mp4a', height: 1080, filesize: 50e6 }]), { best: 50e6, '4k': 50e6, '1080': 50e6 })
  assert.deepEqual(estimateSizes(undefined), {}); assert.deepEqual(estimateSizes([null, 5, {}]), {})
  assert.deepEqual(estimateSizes([{ vcodec: 'avc1', acodec: 'mp4a', height: 720 }]), {}, 'no size info')
})

test('parseProbe: video has length and sizes', () => {
  const r = parseProbe({ title: 'T', duration: 252, extractor_key: 'Youtube', formats: [{ vcodec: 'avc1', acodec: 'mp4a', height: 720, filesize: 9e6 }] }, 'https://www.youtube.com/watch?v=x')
  assert.equal(r.kind, 'video'); assert.equal(r.duration, 252); assert.equal(r.sizes.best, 9e6)
  assert.equal(parseProbe({ title: 'T' }, 'https://x.com/a').duration, null)
})

test('queue order: applyOrder, moveWithin, settleOrder', () => {
  assert.deepEqual(applyOrder(['a', 'b', 'c', 'd'], ['c', 'a']), ['c', 'a', 'b', 'd'])
  assert.deepEqual(applyOrder(['a', 'b'], ['x', 'b', 'b', 'a']), ['b', 'a'], 'unknown and repeated ids are ignored')
  assert.deepEqual(applyOrder(['a', 'b'], []), ['a', 'b'])
  assert.deepEqual(startOrder(['a', 'b', 'c']), ['a', 'b', 'c'], 'the list is oldest on top; the top starts first')
  assert.deepEqual(applyOrder(['a', 'b', 'c', 'd'], startOrder(['a', 'c', 'b', 'd'])), ['a', 'c', 'b', 'd'])
  const movable = (id) => id.startsWith('w')
  const o = ['w1', 'r1', 'w2', 'w3', 'd1']
  assert.deepEqual(moveWithin(o, 'w3', -1, movable), ['w1', 'r1', 'w3', 'w2', 'd1'])
  assert.deepEqual(moveWithin(o, 'w3', -2, movable), ['w3', 'r1', 'w1', 'w2', 'd1'], 'jumps over a card that cannot move; it stays put')
  assert.equal(moveWithin(o, 'w1', -1, movable), null); assert.equal(moveWithin(o, 'w3', 1, movable), null)
  assert.equal(moveWithin(o, 'r1', 1, movable), null); assert.equal(moveWithin(o, 'zz', 1, movable), null)
  assert.deepEqual(settleOrder(['w1', 'w2', 'r1', 'w3', 'd1'], o, movable), ['w1', 'r1', 'w2', 'w3', 'd1'])
  assert.deepEqual(settleOrder(['w3', 'r1', 'w1', 'w2', 'd1'], o, movable), ['w3', 'r1', 'w1', 'w2', 'd1'])
})

test('place in line and quality pill hints', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th'])
  assert.equal(placeLabel(1), 'Next'); assert.equal(placeLabel(2), '2nd in line'); assert.equal(placeLabel(3), '3rd in line')
  assert.equal(maxHeightOf([{ vcodec: 'avc1', height: 240 }, { vcodec: 'none', height: 999 }, { vcodec: 'avc1', height: 144 }]), 240); assert.equal(maxHeightOf([]), null); assert.equal(maxHeightOf(undefined), null)
  const sz = { best: 90, '4k': 90, '1080': 80, '720': 40 }
  assert.deepEqual(pillHints(sz, 2160), { dim: [], sizes: sz })
  assert.deepEqual(pillHints(sz, null), { dim: [], sizes: sz }, 'unknown height: nothing dimmed')
  assert.deepEqual(pillHints({ best: 9, '4k': 9, '1080': 9, '720': 9 }, 240), { dim: ['4k', '1080', '720'], sizes: { best: 9 } })
  assert.deepEqual(pillHints({ best: 9, '4k': 9, '1080': 9, '720': 7 }, 1080), { dim: ['4k'], sizes: { best: 9, '1080': 9, '720': 7 } })
  assert.deepEqual(pillHints({ best: 9, '4k': 9, '1080': 9, '720': 9 }, 1080), { dim: ['4k'], sizes: { best: 9 } }, 'all the same: Best only')
  assert.deepEqual(pillHints({ best: 5, '4k': 5, '1080': 5, '720': 5 }, 1038), { dim: ['4k'], sizes: { best: 5 } }, '1038 is close enough to 1080')
  assert.deepEqual(pillHints({}, 240), { dim: ['4k', '1080', '720'], sizes: {} })
})

test('dock progress and badge', () => {
  const sl = (state, percent = 0) => ({ state, percent })
  assert.deepEqual(dockPlan([], { platform: 'darwin' }), { progress: -1, mode: 'none', badge: 0 })
  assert.deepEqual(dockPlan([sl('done', 100), sl('error')], { platform: 'darwin' }), { progress: -1, mode: 'none', badge: 0 }, 'finished ones are not active')
  assert.deepEqual(dockPlan([sl('running', 50)], { platform: 'darwin' }), { progress: 0.5, mode: 'normal', badge: 1 })
  assert.deepEqual(dockPlan([sl('running', 100), sl('waiting', 0), sl('paused', 50)], { platform: 'win32' }), { progress: 0.5, mode: 'normal', badge: 3 })
  assert.equal(dockPlan([sl('paused', 40), sl('paused', 60)]).mode, 'paused')
  assert.equal(dockPlan([sl('paused', 40), sl('paused', 60)]).progress, 0.5)
  assert.equal(dockPlan([sl('running', 250), sl('running', -5)]).progress, 0.5, 'percent is clamped')
  assert.equal(dockPlan([sl('running', NaN)]).progress, 0)
  assert.deepEqual(dockPlan([], { platform: 'win32', errorFlash: true }), { progress: 1, mode: 'error', badge: 0 })
  assert.deepEqual(dockPlan([], { platform: 'darwin', errorFlash: true }), { progress: -1, mode: 'none', badge: 0 }, 'error mode is Windows only')
  assert.equal(dockPlan([sl('running', 30)], { platform: 'win32', errorFlash: true }).mode, 'error')
})

test('notification decision', () => {
  const b = { enabled: true, focused: false, state: 'done', batch: false, title: 'Me at the zoo', done: 0, total: 0 }
  assert.deepEqual(notifyDecision(b), { title: 'Download finished', body: 'Me at the zoo' })
  assert.deepEqual(notifyDecision({ ...b, state: 'error' }), { title: 'Download failed', body: 'Me at the zoo' })
  assert.deepEqual(notifyDecision({ ...b, batch: true, title: 'Clips', done: 18, total: 20 }), { title: 'Batch finished', body: 'Clips\n18 of 20 done' })
  assert.deepEqual(notifyDecision({ ...b, batch: true, state: 'error', title: 'Clips', total: 3 }), { title: 'Download failed', body: 'Clips' })
  assert.equal(notifyDecision({ ...b, focused: true }), null, 'no message while the window is in front')
  assert.equal(notifyDecision({ ...b, enabled: false }), null, 'switch off')
  assert.equal(notifyDecision({ ...b, state: 'cancelled' }), null, 'cancel is silent')
  assert.equal(notifyDecision({ ...b, title: '' }).body, 'Video')
})

test('disk space decision', () => {
  const MB = 1e6, GB = 1e9
  assert.deepEqual(diskDecision(800 * MB, 1.2 * GB), { warn: true, message: 'Only 800 MB free on this disk. This download needs about 1.2 GB.' })
  assert.equal(diskDecision(1.6 * GB, 1.2 * GB).warn, true, 'needs size + 500 MB')
  assert.equal(diskDecision(1.7 * GB, 1.2 * GB).warn, false)
  assert.equal(diskDecision(1.7 * GB + 1, 1.2 * GB).warn, false)
  assert.equal(diskDecision(900 * MB, null).warn, true, 'unknown size: under 1 GB warns')
  assert.equal(diskDecision(900 * MB, null).message, 'Only 900 MB free on this disk. This download may not fit.')
  assert.equal(diskDecision(1 * GB, null).warn, false)
  assert.equal(diskDecision(5 * GB, null).warn, false)
  assert.equal(diskDecision(900 * MB, 0).warn, true, 'zero size counts as unknown')
  assert.equal(diskDecision(-1, 5 * GB).warn, false, 'unknown free space never blocks')
  assert.equal(diskDecision(NaN, null).warn, false)
})

test('play: only known paths', () => {
  const known = ['/Users/a/Downloads/YouTube/Me at the zoo.mp4', '/Users/a/Downloads/YouTube/Clips/']
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Me at the zoo.mp4', known, 'darwin'), true)
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Clips', known, 'darwin'), true, 'trailing slash does not matter')
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Clips/../Me at the zoo.mp4', known, 'darwin'), true, 'normalised to a known file')
  assert.equal(isKnownPath('/etc/passwd', known, 'darwin'), false)
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Clips/other.mp4', known, 'darwin'), false, 'a file inside a known folder is not known')
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Me at the zoo.mp4.exe', known, 'darwin'), false, 'prefix is not enough')
  assert.equal(isKnownPath('/Users/a/Downloads/YouTube/Clips/../../../../etc/passwd', known, 'darwin'), false)
  assert.equal(isKnownPath('', known, 'darwin'), false); assert.equal(isKnownPath(undefined, known, 'darwin'), false); assert.equal(isKnownPath(42, known, 'darwin'), false)
  assert.equal(isKnownPath('Me at the zoo.mp4', ['Me at the zoo.mp4'], 'darwin'), false, 'relative paths are refused')
  assert.equal(isKnownPath('/Users/a/x\0.mp4', ['/Users/a/x\0.mp4'], 'darwin'), false, 'NUL byte')
  assert.equal(isKnownPath('C:\\Users\\A\\Videos\\Zoo.mp4', ['c:\\users\\a\\videos\\zoo.mp4'], 'win32'), true, 'Windows paths are not case sensitive')
  assert.equal(isKnownPath('C:\\Users\\A\\Videos\\Zoo.mp4', ['C:\\Users\\A\\Videos\\Zoo.mp4'], 'darwin'), false)
  assert.equal(isKnownPath('C:\\Windows\\System32\\cmd.exe', ['C:\\Users\\A\\Videos\\Zoo.mp4'], 'win32'), false)
  assert.equal(dirOf('/a/b/c.mp4'), '/a/b'); assert.equal(dirOf('C:\\a\\b\\c.mp4'), 'C:\\a\\b'); assert.equal(dirOf('c.mp4'), '')
})

test('history search: case and accent insensitive', () => {
  const e = (title, site = 'Youtube', domain = 'youtube.com', url = 'https://youtube.com/watch?v=1') => ({ id: title, title, url, site, domain, thumbnail: '', path: '', size: 0, date: 0, quality: '', status: 'done' })
  const list = [e('Café del Mar'), e('Me at the zoo'), e('Ärger im Büro', 'Vimeo', 'vimeo.com', 'https://vimeo.com/9')]
  assert.deepEqual(searchHistory(list, 'CAFE').map((x) => x.title), ['Café del Mar'])
  assert.deepEqual(searchHistory(list, 'café').map((x) => x.title), ['Café del Mar'])
  assert.deepEqual(searchHistory(list, 'arger').map((x) => x.title), ['Ärger im Büro'])
  assert.deepEqual(searchHistory(list, 'BURO').map((x) => x.title), ['Ärger im Büro'])
  assert.deepEqual(searchHistory(list, 'vimeo').map((x) => x.title), ['Ärger im Büro'], 'site and domain')
  assert.equal(searchHistory(list, 'youtube.com').length, 2)
  assert.equal(searchHistory(list, '  ').length, 3, 'blank shows everything')
  assert.equal(searchHistory(list, 'zzz').length, 0)
  assert.equal(fold('Crème BRÛLÉE'), 'creme brulee')
})

// ---- app updates (Mac) ----
test('app update: semver compare', () => {
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1)
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0)
  assert.equal(compareSemver('v1.0.1', '1.0.2'), -1)
  assert.equal(compareSemver('1.10.0', '1.9.0'), 1, 'numbers, not text')
  assert.equal(compareSemver('2.0.0-beta.1', '2.0.0'), -1, 'pre-release sorts first')
  assert.equal(compareSemver('x', '1.0.0'), 0, 'not comparable')
  assert.ok(isNewer('1.1.0', '1.0.0')); assert.ok(!isNewer('1.0.0', '1.0.0')); assert.ok(!isNewer('0.9.0', '1.0.0'))
  assert.equal(parseSemver('1.2'), null)
})

const REPO_URL = DOWNLOAD_PREFIX + 'v1.2.0/'
const relOf = (over = {}) => ({
  tag_name: 'v1.2.0', draft: false, prerelease: false,
  assets: [
    { name: 'Haho-Video-Downloader-1.2.0-mac-arm64.zip', browser_download_url: REPO_URL + 'Haho-Video-Downloader-1.2.0-mac-arm64.zip' },
    { name: 'SHA256SUMS.txt', browser_download_url: REPO_URL + 'SHA256SUMS.txt' }
  ], ...over
})
test('app update: asset pick and URL allow-list', () => {
  const a = pickAppAssets(relOf(), '1.0.0')
  assert.equal(a.version, '1.2.0'); assert.equal(a.zipName, zipName('1.2.0')); assert.ok(a.zipUrl.startsWith(DOWNLOAD_PREFIX)); assert.ok(a.sumsUrl.endsWith('SHA256SUMS.txt'))
  assert.equal(pickAppAssets(relOf(), '1.2.0'), null, 'same version')
  assert.equal(pickAppAssets(relOf(), '1.3.0'), null, 'older release')
  assert.equal(pickAppAssets(relOf({ draft: true }), '1.0.0'), null)
  assert.equal(pickAppAssets(relOf({ prerelease: true }), '1.0.0'), null)
  assert.equal(pickAppAssets(relOf({ tag_name: 'nightly' }), '1.0.0'), null)
  assert.equal(pickAppAssets(relOf({ assets: relOf().assets.slice(0, 1) }), '1.0.0'), null, 'no checksum file')
  assert.equal(pickAppAssets(relOf({ assets: relOf().assets.slice(1) }), '1.0.0'), null, 'no zip')
  const evil = relOf({ assets: relOf().assets.map((x) => ({ ...x, browser_download_url: 'https://evil.example/' + x.name })) })
  assert.equal(pickAppAssets(evil, '1.0.0'), null, 'other host refused')
  const other = relOf({ assets: relOf().assets.map((x) => ({ ...x, browser_download_url: 'https://github.com/someone/else/releases/download/v1.2.0/' + x.name })) })
  assert.equal(pickAppAssets(other, '1.0.0'), null, 'other repo refused')
  assert.equal(pickAppAssets(relOf({ assets: [{ name: 'x' }] }), '1.0.0'), null)
  assert.equal(pickAppAssets(null, '1.0.0'), null)
  // test feed: its own origin is allowed, and only when a feed is set
  const local = relOf({ assets: relOf().assets.map((x) => ({ ...x, browser_download_url: 'http://127.0.0.1:5555/' + x.name })) })
  assert.equal(pickAppAssets(local, '1.0.0'), null)
  assert.ok(pickAppAssets(local, '1.0.0', 'http://127.0.0.1:5555/release.json'))
  assert.equal(pickAppAssets(local, '1.0.0', 'http://127.0.0.1:6666/release.json'), null, 'another port is another origin')
  assert.ok(!isAllowedUrl('http://127.0.0.1:5555.evil.com/x', 'http://127.0.0.1:5555/f'))
  assert.ok(isAllowedUrl(DOWNLOAD_PREFIX + 'v1/x.zip'))
})

test('app update: checksum verify', () => {
  const data = Buffer.from('zip bytes'), h = sha256(data), n = 'Haho-Video-Downloader-1.2.0-mac-arm64.zip'
  const sums = `${h}  ${n}\n${'0'.repeat(64)}  other.exe\n`
  assert.ok(checksumOk(h, sums, n))
  assert.ok(checksumOk(h.toUpperCase(), sums, n))
  assert.ok(!checksumOk(sha256(Buffer.from('other')), sums, n), 'wrong sum')
  assert.ok(!checksumOk(h, sums, 'missing.zip'), 'name not listed')
  assert.ok(!checksumOk(h, '', n))
})

test('app update: install script', () => {
  const sc = buildInstallScript({ pid: 4242, appPath: "/Applications/Haho's Video Downloader.app", newPath: '/Users/a/Library/Application Support/x/app-update/new/Haho Video Downloader.app', cleanupDir: '/Users/a/Library/Application Support/x/app-update', reopen: true })
  assert.ok(sc.startsWith('#!/bin/sh'))
  assert.ok(sc.includes('PID=4242'))
  assert.ok(sc.includes(`OLD='/Applications/Haho'\\''s Video Downloader.app'`), 'single quote escaped')
  assert.ok(sc.includes("NEW='/Users/a/Library/Application Support/x/app-update/new/Haho Video Downloader.app'"), 'spaces quoted')
  assert.ok(sc.includes('kill -0 "$PID"'), 'waits for the app')
  assert.ok(sc.indexOf('mv "$OLD" "$BAK"') < sc.indexOf('ditto "$NEW" "$OLD"'), 'old moved aside before the copy')
  assert.ok(sc.includes('mv "$BAK" "$OLD"'), 'restores the old app when the copy fails')
  assert.ok(sc.includes('xattr -dr com.apple.quarantine "$OLD"'))
  assert.ok(sc.trimEnd().split('\n').slice(-2)[0] === 'open "$OLD"', 'opens the new app at the end')
  assert.ok(!/\$\(|`/.test(sc.replace(/\$\(\(.*?\)\)/g, '')), 'no command substitution from paths')
  const quiet = buildInstallScript({ pid: 1, appPath: '/A/B.app', newPath: '/n/B.app', cleanupDir: '/n', reopen: false })
  assert.ok(!quiet.includes('open "$OLD"'), 'quit-time install does not reopen')
  const evil = buildInstallScript({ pid: 1, appPath: '/A/$(rm -rf ~).app', newPath: '/n/`x`.app', cleanupDir: '/n', reopen: true })
  assert.ok(evil.includes("OLD='/A/$(rm -rf ~).app'") && evil.includes("NEW='/n/`x`.app'"), 'dangerous characters stay inside single quotes')
  assert.equal(shQuote("a'b"), `'a'\\''b'`)
  assert.equal(appRootOf('/Applications/Haho Video Downloader.app/Contents/MacOS/Haho Video Downloader'), '/Applications/Haho Video Downloader.app')
  assert.equal(appRootOf('/usr/local/bin/node'), null)
})

test('app update: restart waits for running downloads', () => {
  assert.equal(restartDecision([]), 'restart')
  assert.equal(restartDecision(['done', 'error', 'cancelled', 'paused']), 'restart')
  assert.equal(restartDecision(['done', 'running']), 'ask')
  assert.equal(restartDecision(['waiting']), 'ask')
})

const pr = (v = {}, a = {}, extra = []) => ({ format: { duration: '10.5', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' }, streams: [
  { codec_type: 'video', codec_name: 'h264', profile: 'High', level: 40, pix_fmt: 'yuv420p', width: 1920, height: 1080, avg_frame_rate: '30000/1001', ...v },
  { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000', ...a }, ...extra] })

test('old TV: which files need a conversion', () => {
  const ready = (...x) => tvReady(tvPlan(pr(...x)))
  assert.ok(ready())
  assert.ok(ready({ width: 1280, height: 720, avg_frame_rate: '60000/1001', level: 32 }), '720p at 60 plays')
  assert.ok(!ready({ avg_frame_rate: '60/1', level: 42 }), '1080p at 60 is converted')
  for (const v of [{ codec_name: 'av1' }, { codec_name: 'vp9' }, { codec_name: 'hevc' }, { width: 3840, height: 2160 }, { width: 1080, height: 1920 }, { pix_fmt: 'yuv420p10le' }, { profile: 'High 10' }, { level: 42 }, { level: 51 }])
    assert.ok(!ready(v), JSON.stringify(v))
  const opus = tvPlan(pr({}, { codec_name: 'opus' }))
  assert.ok(opus.copyVideo && opus.audio[0] === 'aac')
  assert.deepEqual(tvPlan(pr({}, { channels: 6 })).audio, ['ac3'], '5.1 becomes AC3')
  assert.ok(ready({}, { codec_name: 'ac3', channels: 6 })); assert.ok(!ready({}, { profile: 'HE-AAC' }))
  for (const c of ['opus', 'vorbis', 'eac3', 'wmav2', 'mp3', 'dts']) assert.ok(!ready({}, { codec_name: c }), c)
  assert.ok(!tvReady(tvPlan(pr(), false)), 'the index must be at the start')
  assert.equal(opus.duration, 10.5)
  assert.equal(tvPlan({ streams: [] }), null); assert.equal(tvPlan(null), null)
  // a cover picture is not the video
  const cover = { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } }
  const withCover = tvPlan(pr({}, {}, [cover]))
  assert.ok(withCover.copyVideo && withCover.remux, 'the cover is dropped without a conversion')
  const first = pr({ codec_name: 'vp9' }); first.streams.unshift(cover)
  assert.equal(tvPlan(first).video, 1)
})

test('old TV: HDR, frame rates, and the check of the new file', () => {
  const hdr = tvPlan(pr({ codec_name: 'vp9', profile: 'Profile 2', pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084', width: 3840, height: 2160, avg_frame_rate: '60/1' }))
  assert.ok(hdr.hdr && !hdr.copyVideo && hdr.fps === '')
  assert.ok(tvPlan(pr({ color_transfer: 'arib-std-b67' })).hdr); assert.ok(!tvPlan(pr({ pix_fmt: 'yuv410p' })).hdr)
  const hevc = pr({ codec_name: 'hevc', profile: 'Main 10', pix_fmt: 'yuv420p10le', level: 120 })
  assert.ok(tvPlan(hevc).copyVideo && tvPlan(hevc).remux, 'HDR in MP4 is copied to MKV')
  hevc.format.format_name = 'matroska,webm'; assert.ok(tvReady(tvPlan(hevc)))
  const fps = (r) => tvPlan(pr({ avg_frame_rate: r })).fps
  assert.deepEqual(['60/1', '60000/1001', '50/1', '48/1', '40/1', '30/1', '25/1'].map(fps), ['30', '30000/1001', '25', '24', '30', '', ''])

  const before = tvPlan(pr({ codec_name: 'av1' })), good = tvPlan(pr())
  assert.ok(tvVerified(before, good)); assert.ok(tvVerified(before, { ...good, duration: 13 })); assert.ok(!tvVerified(before, { ...good, duration: 6 }))
  assert.ok(!tvVerified(before, { ...good, audio: [] }), 'lost sound'); assert.ok(!tvVerified(before, null)); assert.ok(!tvVerified(hdr, good), 'lost HDR')
})

test('old TV: finds the index of an MP4', () => {
  const box = (type, size) => { const b = Buffer.alloc(size); b.writeUInt32BE(size, 0); b.write(type, 4, 'latin1'); return b }
  const fast = (...boxes) => { const f = Buffer.concat(boxes); return mp4FastStart((p) => f.subarray(p, p + 16)) }
  assert.ok(fast(box('ftyp', 24), box('moov', 40), box('mdat', 100)))
  assert.ok(!fast(box('ftyp', 24), box('free', 8), box('mdat', 100), box('moov', 40)))
  assert.ok(!fast(box('ftyp', 24), box('moov', 40), box('moof', 30), box('mdat', 100)), 'pieces')
  assert.ok(!fast(box('ftyp', 0 + 8)))
})

test('old TV: ffmpeg arguments and progress', () => {
  const after = (a, k) => a[a.indexOf(k) + 1]
  const only = tvArgs(tvPlan(pr({}, { codec_name: 'opus' })), 'a.mp4', 'b.mp4')
  assert.ok(!only.includes('libx264') && after(only, '-c:a:0') === 'aac', 'only the sound is converted')
  const both = tvArgs(tvPlan(pr({ codec_name: 'av1', avg_frame_rate: '60/1' })), 'a.mp4', 'b.mp4')
  assert.equal(after(both, '-c:v'), 'libx264'); assert.ok(after(both, '-vf').includes('fps=30,')); assert.equal(after(both, '-level:v'), '4.0')
  assert.ok(!both.includes('-c:a:0')); assert.equal(both.at(-1), 'b.mp4'); assert.ok(both.includes('+faststart'))
  const nv = tvArgs(tvPlan(pr({ pix_fmt: 'yuv420p10le' })), 'a.mp4', 'b.mkv', TV_ENCODERS.hevc[0])
  assert.equal(after(nv, '-c:v'), 'hevc_nvenc'); assert.ok(after(nv, '-vf').endsWith('format=p010le')); assert.equal(after(nv, '-c:s'), 'srt'); assert.ok(!nv.includes('+faststart'))
  assert.ok(tvEncoderTest(TV_ENCODERS.h264[1]).includes('h264_qsv'))
  assert.equal(tvProgress('out_time_us=1500000'), 1.5); assert.equal(tvProgress('out_time_us=N/A'), null); assert.equal(tvProgress('speed=2x'), null)
  assert.equal(tvTempName('/x/a.b (TV).mp4'), '/x/a.b (TV).ftv.mp4'); assert.equal(tvTempName('/x/a.b (TV).mp4', true), '/x/a.b (TV).ftv.mkv')
  assert.equal(tvFinalName('/x/a.b (TV).mp4', true), '/x/a.b (TV).mkv'); assert.equal(tvFinalName('/x/a (TV).mp4', false), '/x/a (TV).mp4')
})

test('clean file names', () => {
  const cases = [
    ['\u0627\u0644\u0644\u0647 \u064a\u0639\u0644\u0645 \uff5c Nasheed By\uff1a Test', "allh y'lm Nasheed By Test"],
    ['\u0645\u064f\u062d\u064e\u0645\u0651\u062f \u0661\u0662\u0663', 'mhmd 123'],
    ['Caf\u00e9 \u00dcber \ud83c\udfb5 "x" <y> a/b\\c:d*e?', 'Cafe Uber x y a b c d e'],
    ['\u202bAC/DC\u202c 100% [HD] v1.2\nline', 'AC DC 100 HD v1.2 line'],
    ['\ud83c\udfb5\u65e5\u672c', 'a_B-1'], ['--- dash', 'dash'], ['...hidden. ', 'hidden'], ['a'.repeat(100), 'a'.repeat(100)], ['a'.repeat(99) + ' bcd', 'a'.repeat(99), ' - a_B-1']
  ]
  for (const [title, want] of cases) assert.equal(cleanName(title, 'a_B-1'), want)
  assert.equal(batchFolderName('\u0646\u0634\u064a\u062f \uff5c 1'), 'nshyd 1'); assert.equal(batchFolderName('\ud83c\udfb5'), 'Playlist'); assert.equal(batchFolderName('CON'), 'CON_')
  // The real yt-dlp must make the same names. Nothing is downloaded.
  const ytdlp = '/opt/homebrew/bin/yt-dlp'
  if (!existsSync(ytdlp)) return
  const dir = mkdtempSync(join(tmpdir(), 'vd-names-'))
  try {
    for (const [title, want, cut = ''] of cases) {
      const f = join(dir, 'i.json')
      writeFileSync(f, JSON.stringify({ id: 'a_B-1', title, ext: 'mp4', extractor: 'x', extractor_key: 'X', webpage_url: 'http://127.0.0.1/', formats: [{ url: 'http://127.0.0.1/x.mp4', format_id: '1', ext: 'mp4' }] }))
      const got = JSON.parse(execFileSync(ytdlp, ['--ignore-config', '--load-info-json', f, '--simulate', ...cleanNameArgs(), '-o', `${FILE_NAME}.%(ext)s`, '--print', '%(.{filename,title})j'], { encoding: 'utf8' }))
      assert.equal(got.filename, `${want}${cut}.mp4`); assert.equal(got.title, title, 'the title is not changed')
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('old TV: download arguments', () => {
  const a = args({ quality: 'tv', videoFormat: 'mkv' })
  assert.equal(val(a, '-f'), TV_FORMAT); assert.equal(val(a, '-S'), TV_SORT)
  assert.equal(val(a, '--remux-video'), 'mp4', 'always MP4'); assert.equal(val(a, '--merge-output-format'), 'mp4')
  assert.ok(val(a, '-o').endsWith(`/${FILE_NAME} (TV).%(ext)s`), 'own file name')
  assert.ok(a.every((s) => /^[\x20-\x7e]*$/.test(s)), 'only plain letters on the command line')
  assert.ok(args({ quality: '1080' }).includes('--replace-in-metadata'), 'clean names for every quality')
  assert.ok(!args({ quality: '1080' }).includes('-S'))
  assert.equal(normalizeOptions({ quality: 'tv' }).quality, 'tv')
  assert.equal(qualityLabel({ quality: 'tv', videoFormat: 'mkv', audioFormat: 'mp3' }), 'Old TV MP4')
})
