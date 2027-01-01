// "Old TV" quality: files that a TV from about 2013 can play from USB. Pure helpers, no Electron imports.
// The target, made for a 2014 Sony Bravia:
// - Always MP4 with the index first. H.264 up to level 4.1, 8-bit, at most 1920x1080 at 30 fps or 1280x720 at 60 fps.
// - Sound: AAC-LC stereo at 44100 Hz.
// - HDR video is changed to normal colors.

// Prefer files that need no conversion. 30 fps at 1080p first, then 720p at any speed, then anything up to 1080p.
const AVC = "[vcodec~='^(avc|h264)']"
const AAC = 'ba[acodec^=mp4a]'
export const TV_FORMAT = [
  `bv*${AVC}[height>720][height<=1080][fps<=?30]+${AAC}`,
  `bv*${AVC}[height>=480][height<=720]+${AAC}`,
  `bv*[height<=1080]+${AAC}`, 'bv*[height<=1080]+ba', 'b[height<=1080]', 'bv*+ba', 'b'
].join('/')
// For the wider choices: the best size first, and H.264 when sizes are equal.
export const TV_SORT = 'res,vcodec:h264,acodec:aac'

export const TV_PROBE_ARGS = ['-v', 'error', '-show_streams', '-show_format', '-of', 'json']

export type TvAudio = 'copy' | 'aac'
export interface TvPlan {
  duration: number
  video: number // which video stream is the real one (a cover picture is a video stream too)
  hdr: boolean // HDR colors (PQ or HLG): must be changed to normal colors
  copyVideo: boolean
  audio: TvAudio[] // one entry for each sound track
  fps: string // new frame rate, empty = keep
  remux: boolean // the streams are fine but the file must be written again
}

const rate = (s: unknown): number => {
  const [a, b] = String(s ?? '').split('/').map(Number)
  return a > 0 && (b ?? 1) > 0 ? a / (b ?? 1) : 0
}
// Half the speed keeps the movement even (50 -> 25, 59.94 -> 29.97). Odd speeds become 30.
function slower(fps: number): string {
  const half: [number, string][] = [[24000 / 1001, '24000/1001'], [24, '24'], [25, '25'], [30000 / 1001, '30000/1001'], [30, '30']]
  return half.find(([v]) => Math.abs(fps / 2 - v) < 0.012)?.[1] ?? '30'
}
const isHdr = (v: any) => ['smpte2084', 'arib-std-b67'].includes(v.color_transfer)

const audioPlan = (s: any): TvAudio =>
  s.codec_name === 'aac' && Number(s.channels) === 2 && Number(s.sample_rate) === 44100 && (!s.profile || s.profile === 'LC') ? 'copy' : 'aac'

// Reads the ffprobe JSON and says which parts must be converted. null when there is no video.
// fastStart: the index of an MP4 is at the start of the file (see mp4FastStart).
export function tvPlan(probe: any, fastStart = true): TvPlan | null {
  const all: any[] = Array.isArray(probe?.streams) ? probe.streams : []
  const videos = all.filter((s) => s?.codec_type === 'video')
  const n = videos.findIndex((s) => s.disposition?.attached_pic !== 1)
  if (n < 0) return null
  const v = videos[n]
  const w = Number(v.width) || 0, h = Number(v.height) || 0, fps = rate(v.avg_frame_rate) || rate(v.r_frame_rate)
  const hdr = isHdr(v), fits = w <= 1920 && h <= 1080
  const small = w <= 1280 && h <= 720
  const fpsOk = fps <= (small ? 61 : 31)
  const level = Number(v.level) || 0
  const profileOk = /baseline/i.test(v.profile ?? '') ? level <= 30 : /^(main|high)$/i.test(v.profile ?? '') && level <= 41
  const copyVideo = fits && !hdr && v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && profileOk && fpsOk
  const format = String(probe?.format?.format_name ?? '')
  return {
    duration: Number(probe?.format?.duration) || 0, video: n, hdr, copyVideo,
    audio: all.filter((s) => s?.codec_type === 'audio').map(audioPlan),
    fps: fpsOk ? '' : slower(fps),
    remux: videos.length > 1 || !format.includes('mp4') || !fastStart
  }
}
export const tvReady = (p: TvPlan) => p.copyVideo && !p.remux && p.audio.every((a) => a === 'copy')

// The new file must fit the TV, have every sound track, and be as long as the first one (3 seconds of play).
export const tvVerified = (before: TvPlan, after: TvPlan | null): boolean =>
  !!after && tvReady(after) && after.audio.length === before.audio.length &&
  (!(before.duration > 0) || Math.abs(after.duration - before.duration) <= 3)

// Reads the top parts of an MP4. True when the index ("moov") is before the video data and the file is in one piece.
// read(pos) gives 16 bytes, or fewer at the end of the file.
export function mp4FastStart(read: (pos: number) => Buffer): boolean {
  let pos = 0, index = false
  for (let i = 0; i < 100; i++) {
    const b = read(pos)
    if (b.length < 8) return index
    const type = b.toString('latin1', 4, 8)
    if (type === 'moof') return false
    if (type === 'mdat') return index
    if (type === 'moov') index = true
    let size = b.readUInt32BE(0)
    if (size === 1 && b.length === 16) size = Number(b.readBigUInt64BE(8))
    if (size < 8) return index
    pos += size
  }
  return index
}

// ---- encoders: the graphics card first (NVIDIA, then Intel), then the processor ----
export interface TvEncoder { name: string; pix: string; args: string[] }
const VBV = ['-maxrate', '20M', '-bufsize', '25M'] // the limit of H.264 level 4.0
export const TV_ENCODERS: TvEncoder[] = [
  { name: 'h264_nvenc', pix: 'yuv420p', args: ['-preset', 'p5', '-cq', '21', '-b:v', '0', ...VBV, '-profile:v', 'high', '-level:v', '4.0', '-bf', '2'] },
  { name: 'h264_qsv', pix: 'nv12', args: ['-preset', 'medium', '-global_quality', '22', '-profile:v', 'high', '-level:v', '4.0'] },
  { name: 'libx264', pix: 'yuv420p', args: ['-preset', 'medium', '-crf', '21', ...VBV, '-profile:v', 'high', '-level:v', '4.0'] }
]
export const softwareEncoder = () => TV_ENCODERS[TV_ENCODERS.length - 1]
// HDR to normal colors. Needs the zscale filter, which not every ffmpeg has.
const TONEMAP = ['zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv']
// A very short test video. It fails when this computer does not have the hardware.
export const tvEncoderTest = (e: TvEncoder): string[] => ['-hide_banner', '-nostdin', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=0.3', '-vf', `format=${e.pix}`, '-c:v', e.name, ...e.args, '-f', 'null', '-']

export function tvArgs(p: TvPlan, input: string, output: string, enc: TvEncoder = softwareEncoder(), tonemap = p.hdr): string[] {
  const a = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-progress', 'pipe:1', '-nostats', '-i', input,
    '-map', `0:v:${p.video}`, '-map', '0:a?', '-map', '0:s?', '-map_metadata', '0', '-c', 'copy']
  if (!p.copyVideo) {
    const filter = ["scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:out_range=tv", ...(p.fps ? [`fps=${p.fps}`] : []), ...(tonemap ? TONEMAP : []), ...(p.hdr && !tonemap ? ['setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709'] : []), `format=${enc.pix}`].join(',')
    a.push('-c:v', enc.name, '-vf', filter, ...enc.args)
  }
  p.audio.forEach((t, i) => {
    if (t === 'copy') return
    const s = `:a:${i}`
    a.push(`-c${s}`, t, `-b${s}`, '192k', `-ac${s}`, '2', `-ar${s}`, '44100')
  })
  a.push('-movflags', '+faststart', output)
  return a
}

// One line of ffmpeg -progress output -> seconds of video written so far. null for other lines.
export function tvProgress(line: string): number | null {
  const m = /^out_time_us=(\d+)/.exec(line.trim())
  return m ? Number(m[1]) / 1e6 : null
}

// Every Old TV file ends as MP4.
export const tvFinalName = (file: string) => file.replace(/\.[^.\\/]+$/, '') + '.mp4'
// Work file next to the video. The ".ftv." part makes the app's normal cleanup of partial files remove it.
export const tvTempName = (file: string) => file.replace(/\.[^.\\/]+$/, '') + '.ftv.mp4'
