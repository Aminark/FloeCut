import { t } from './i18n'

type Cue = { start: number; length: number; text: string }

// Match the video export's half-open interval. Round only when writing the
// output file, so an edit on a frame boundary doesn't shift a neighbouring cue.
export function captionsInRange(cues: Cue[], range: { start: number; end: number }) {
  const result: Cue[] = []
  for (const cue of cues) {
    const start = Math.max(cue.start, range.start)
    const end = Math.min(cue.start + cue.length, range.end)
    if (end - start > 1e-7 && cue.text.trim())
      result.push({ start: start - range.start, length: end - start, text: cue.text })
  }
  return result
}

function milliseconds(stamp: string) {
  const match = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)[.,](\d{1,3})$/.exec(stamp)
  if (!match) return NaN
  const [, hours = '0', minutes, seconds, fraction] = match
  return (+hours * 3600 + +minutes * 60 + +seconds) * 1000 + Number(fraction.padEnd(3, '0'))
}

function plainText(body: string) {
  return body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:b|i|u|s|font|c|v|lang|ruby|rt)\b[^>]*>|<[\d:]+[.,]\d+>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

function parseTiming(line: string) {
  if (!line.includes('-->')) return
  const timing = line.trim().match(/^(\S+?)\s*-->\s*(\S+)(?:\s+.*)?$/)
  if (!timing) return
  const start = milliseconds(timing[1])
  const end = milliseconds(timing[2])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return
  return { start: start / 1000, length: (end - start) / 1000 }
}

export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = []
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n(?:[ \t]*\n)+/)
  for (const block of blocks) {
    const lines = block.trim().split('\n')
    if (/^WEBVTT(?:\s|$)/.test(lines[0])) lines.shift()
    if (!lines.length || /^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    // 时间行之前允许有一行 SRT 序号或 WebVTT 标识。
    let index = lines[0].includes('-->') ? 0 : 1
    let timing = parseTiming(lines[index] ?? '')
    if (!timing) continue
    // Some subtitle tools omit blank separators. Only consume a numeric line as
    // an index when it continues a numbered sequence and follows actual text.
    let number = index && /^\d+$/.test(lines[0]) ? Number(lines[0]) : undefined
    for (let i = index + 1; i <= lines.length; i++) {
      const next = i < lines.length ? parseTiming(lines[i]) : undefined
      if (!next && i < lines.length) continue
      const numbered =
        next && number !== undefined && i > index + 2 && lines[i - 1].trim() === String(number + 1)
      const body = plainText(lines.slice(index + 1, numbered ? i - 1 : i).join('\n'))
      if (body) cues.push({ ...timing, text: body })
      if (!next) break
      timing = next
      index = i
      number = numbered ? Number(lines[i - 1]) : undefined
    }
  }
  if (!cues.length)
    throw new Error(
      t(
        '未找到有效字幕，请选择 UTF-8 编码的 SRT 或 WebVTT 文件',
        'No valid subtitles found. Choose a UTF-8 SRT or WebVTT file.',
      ),
    )
  return cues
}

function timestamp(ms: number, decimal: '.' | ',') {
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return (
    fields.map((value) => String(value).padStart(2, '0')).join(':') +
    decimal +
    String(ms % 1000).padStart(3, '0')
  )
}

function orderedCues(cues: Cue[]) {
  return cues
    .filter(
      (cue) =>
        cue.text.trim() &&
        cue.start >= 0 &&
        cue.length > 0 &&
        Number.isSafeInteger(Math.round((cue.start + cue.length) * 1000)),
    )
    .sort((a, b) => a.start - b.start)
}

function timedText(cues: Cue[], web: boolean) {
  const newline = web ? '\n' : '\r\n'
  const decimal = web ? '.' : ','
  return orderedCues(cues)
    .map((cue, index) => {
      const start = Math.round(cue.start * 1000)
      const end = Math.max(start + 1, Math.round((cue.start + cue.length) * 1000))
      const text = cue.text
        .trim()
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r\n?/g, '\n')
        .replace(/\n(?:[ \t]*\n)*/g, newline)
      const timing = timestamp(start, decimal) + ' --> ' + timestamp(end, decimal)
      return (web ? '' : index + 1 + newline) + timing + newline + text
    })
    .join(newline + newline)
}

export function formatSrt(cues: Cue[]) {
  return timedText(cues, false)
}

export function formatVtt(cues: Cue[]) {
  const body = timedText(cues, true)
  return body && 'WEBVTT\n\n' + body + '\n'
}

export function formatTranscript(cues: Cue[]) {
  return orderedCues(cues)
    .map(({ text }) => text.trim().replace(/\r\n?|\n/g, '\r\n'))
    .join('\r\n')
}
