// Usage: npm run release -- 1.1.0 [--dry-run]
// Builds the Mac zip and the Windows installer, then commits, tags, pushes and creates the GitHub release.
// --dry-run does everything except commit, tag, push and release (it warns about a dirty tree, and puts package.json back).
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const version = args.find((a) => !a.startsWith('--'))
const dist = join(root, 'dist')
const out = (cmd, a) => execFileSync(cmd, a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const run = (cmd, a, opts = {}) => { const r = spawnSync(cmd, a, { cwd: root, stdio: 'inherit', ...opts }); if (r.status !== 0) fail(`${cmd} ${a.join(' ')} failed`) }
function fail(m) { console.error(`\nRelease stopped: ${m}`); process.exit(1) }

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) fail('give a version like 1.1.0:  npm run release -- 1.1.0 [--dry-run]')
const tag = `v${version}`
const pkgPath = join(root, 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const gt = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }
if (!gt(version, pkg.version)) fail(`version ${version} must be higher than the current ${pkg.version}`)

const dirty = out('git', ['status', '--porcelain'])
if (dirty) { if (dry) console.warn('Warning (dry run): git is not clean:\n' + dirty + '\n'); else fail('git is not clean. Commit or stash your changes first.') }
if (out('git', ['tag', '--list', tag])) fail(`tag ${tag} already exists`)
if (!dry) {
  const a = spawnSync('gh', ['auth', 'status'], { cwd: root, stdio: 'ignore' })
  if (a.status !== 0) fail('gh is not signed in. Run: gh auth login')
}

const original = readFileSync(pkgPath, 'utf8')
const lockPath = join(root, 'package-lock.json')
const originalLock = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : null
const restore = () => { writeFileSync(pkgPath, original); if (originalLock !== null) writeFileSync(lockPath, originalLock) }
try {
  // 1. bump
  pkg.version = version
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  if (originalLock !== null) {
    const lock = JSON.parse(originalLock); lock.version = version
    if (lock.packages?.['']) lock.packages[''].version = version
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
  }

  // 2. tests and builds
  run('npm', ['run', 'test:parser'])
  const names = {
    zip: `Haho-Video-Downloader-${version}-mac-arm64.zip`,
    exe: `Haho-Video-Downloader-Setup-${version}.exe`
  }
  for (const f of existsSync(dist) ? readdirSync(dist) : []) if (/^Haho-Video-Downloader-/.test(f) || f === 'latest.yml' || f === 'SHA256SUMS.txt') rmSync(join(dist, f), { force: true })
  run('npx', ['electron-vite', 'build'])
  run('npx', ['electron-builder', '--mac', 'zip', '--arm64', '--config', 'electron-builder.json', '--publish', 'never'])
  run('node', ['scripts/fetch-win-tools.mjs'])
  run('npx', ['electron-builder', '--win', 'nsis', '--x64', '--config', 'electron-builder.json', '--publish', 'never'])

  const assets = [names.zip, names.exe, `${names.exe}.blockmap`, 'latest.yml']
  for (const a of assets) if (!existsSync(join(dist, a))) fail(`missing build file dist/${a}`)

  // 3. checksums for the files the app downloads and checks
  const sha = (f) => createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')
  writeFileSync(join(dist, 'SHA256SUMS.txt'), assets.map((a) => `${sha(a)}  ${a}`).join('\n') + '\n')
  assets.push('SHA256SUMS.txt')

  // 4. notes from commit subjects since the last tag
  let last = ''
  try { last = out('git', ['describe', '--tags', '--abbrev=0']) } catch { /* first release */ }
  const subjects = out('git', ['log', last ? `${last}..HEAD` : 'HEAD', '--pretty=format:%s']).split('\n').filter(Boolean)
  const notes = `## What changed\n\n${subjects.map((s) => `- ${s}`).join('\n') || '- Small fixes'}\n\n` +
    `## Install\n\n- Mac (Apple silicon): unzip, move the app to Applications, right-click it and choose Open the first time.\n- Windows: run the Setup file. If SmartScreen appears, click More info, then Run anyway.\n`
  const notesFile = join(dist, 'release-notes.md')
  writeFileSync(notesFile, notes)

  console.log('\nRelease files in dist/:')
  for (const a of assets) console.log(`  ${a}  ${statSync(join(dist, a)).size} bytes`)

  if (dry) { console.log(`\nDry run done. Nothing was committed, tagged, pushed or released.\nNotes:\n${notes}`); restore(); process.exit(0) }

  // 5. commit, tag, push, release
  run('git', ['add', 'package.json', 'package-lock.json'])
  run('git', ['commit', '-m', `Release ${tag}`])
  run('git', ['tag', tag])
  const branch = out('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
  run('git', ['push', 'origin', branch])
  run('git', ['push', 'origin', tag])
  run('gh', ['release', 'create', tag, '--title', `Haho Video Downloader ${version}`, '--notes-file', notesFile, ...assets.map((a) => join(dist, a))])
  console.log(`\nReleased ${tag}.`)
} catch (e) {
  restore(); throw e
}
