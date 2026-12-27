import { frame } from './model'

// The editor's clock uses a fixed 30 fps timebase, independent of export fps.
export function parsePosition(input: string, origin: number, total: number) {
  const value = input.trim().replaceAll('：', ':')
  const sign = value.match(/^[+-]/)?.[0]
  const raw = sign ? value.slice(1) : value
  let seconds: number
  if (/^\d+f$/i.test(raw)) seconds = Number(raw.slice(0, -1)) / 30
  else if (/^\d+:\d{1,2}:\d{1,2}:\d{1,2}$/.test(raw)) {
    const [h, m, s, f] = raw.split(':').map(Number)
    if (m >= 60 || s >= 60 || f >= 30) return
    seconds = h * 3600 + m * 60 + s + f / 30
  } else {
    if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(raw)) return
    const fields = raw.split(':').map(Number)
    if (fields.slice(1).some((n) => n >= 60)) return
    seconds = fields.reduce((sum, n) => sum * 60 + n, 0)
  }
  const result = frame(sign ? origin + (sign === '-' ? -seconds : seconds) : seconds)
  if (!Number.isFinite(result) || result < 0 || result > frame(total)) return
  return Math.min(total, result)
}
