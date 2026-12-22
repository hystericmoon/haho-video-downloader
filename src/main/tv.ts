// "Old TV" quality: files that a TV from about 2013 can play from USB. Pure helpers, no Electron imports.
// The target is H.264 + AAC in MP4, at most 1920x1080 at 30 fps or 1280x720 at 60 fps (Sony's 2014 Bravia codec list).

// Prefer files that need no conversion. 30 fps at 1080p first, then 720p at any speed, then anything up to 1080p.
const AVC = "[vcodec~='^(avc|h264)']"
const AAC = 'ba[acodec^=mp4a]'
export const TV_FORMAT = [
  `bv*${AVC}[height>720][height<=1080][fps<=?30]+${AAC}`,
  `bv*${AVC}[height>=480][height<=720]+${AAC}`,
  `bv*[height<=1080]+${AAC}`, 'bv*[height<=1080]+ba', 'b[height<=1080]', 'b'
].join('/')
// For the wider choices: the best size first, and H.264 when sizes are equal.
export const TV_SORT = 'res,vcodec:h264,acodec:aac'

export const TV_PROBE_ARGS = ['-v', 'error', '-show_streams', '-show_format', '-of', 'json']

export interface TvPlan { duration: number; video: number; copyVideo: boolean; copyAudio: boolean; halveFps: boolean }

const rate = (s: unknown): number => {
  const [a, b] = String(s ?? '').split('/').map(Number)
  return a > 0 && (b ?? 1) > 0 ? a / (b ?? 1) : 0
}

// Reads the ffprobe JSON and says which parts must be converted. null when there is no video.
export function tvPlan(probe: any): TvPlan | null {
  const all: any[] = Array.isArray(probe?.streams) ? probe.streams : []
  const videos = all.filter((s) => s?.codec_type === 'video')
  const n = videos.findIndex((s) => s.disposition?.attached_pic !== 1) // a cover picture is a video stream too
  if (n < 0) return null
  const v = videos[n]
  const w = Number(v.width) || 0, h = Number(v.height) || 0, fps = rate(v.avg_frame_rate) || rate(v.r_frame_rate)
  const small = w <= 1280 && h <= 720
  const fpsOk = fps <= (small ? 61 : 31)
  const level = Number(v.level) || 0
  const profileOk = /baseline/i.test(v.profile ?? '') ? level <= 30 : /^(main|high)$/i.test(v.profile ?? '') && level <= 42
  const copyVideo = v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && profileOk && w <= 1920 && h <= 1080 && fpsOk
  const copyAudio = all.filter((s) => s?.codec_type === 'audio')
    .every((s) => s.codec_name === 'aac' && Number(s.channels) <= 2 && Number(s.sample_rate) <= 48000)
  return { duration: Number(probe?.format?.duration) || 0, video: n, copyVideo, copyAudio, halveFps: !fpsOk }
}
export const tvReady = (p: TvPlan) => p.copyVideo && p.copyAudio

export function tvArgs(p: TvPlan, input: string, output: string): string[] {
  const a = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-progress', 'pipe:1', '-nostats', '-i', input,
    '-map', '0:v', '-map', '0:a?', '-map', '0:s?', '-c', 'copy']
  if (!p.copyVideo) {
    const s = `:v:${p.video}`
    const filter = ["scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", ...(p.halveFps ? ['fps=30'] : []), 'format=yuv420p'].join(',')
    a.push(`-c${s}`, 'libx264', `-filter${s}`, filter, `-preset${s}`, 'veryfast', `-crf${s}`, '20',
      `-profile${s}`, 'high', `-level${s}`, '4.0', `-maxrate${s}`, '20M', `-bufsize${s}`, '25M')
  }
  if (!p.copyAudio) a.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000')
  a.push('-movflags', '+faststart', output)
  return a
}

// One line of ffmpeg -progress output -> seconds of video written so far. null for other lines.
export function tvProgress(line: string): number | null {
  const m = /^out_time_us=(\d+)/.exec(line.trim())
  return m ? Number(m[1]) / 1e6 : null
}

// Work file next to the video. The ".ftv." part makes the app's normal cleanup of partial files remove it.
export const tvTempName = (file: string) => file.replace(/\.[^.\\/]+$/, '') + '.ftv.mp4'
