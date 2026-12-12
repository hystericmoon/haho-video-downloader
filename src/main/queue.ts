// Pure queue helper: which waiting jobs should start now.
export function pickToStart(states: string[], max: number): number[] {
  const running = states.filter((s) => s === 'running').length
  const free = Math.max(0, max - running)
  const out: number[] = []
  states.forEach((s, i) => { if (s === 'waiting' && out.length < free) out.push(i) })
  return out
}

export function clampParallel(n: unknown, d = 3, max = 10): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : d
  return Math.min(max, Math.max(1, v))
}
