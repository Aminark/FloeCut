import { t } from './i18n'

type Cue = { start: number; length: number; text: string }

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

export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = []
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n(?:[ \t]*\n)+/)
  for (const block of blocks) {
    const lines = block.trim().split('\n')
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    // 时间行之前允许有一行 SRT 序号或 WebVTT 标识。
    const index = lines[0].includes('-->') ? 0 : 1
    const timing = lines[index]?.trim().match(/^(\S+?)\s*-->\s*(\S+)(?:\s+.*)?$/)
    if (!timing) continue
    const start = milliseconds(timing[1])
    const end = milliseconds(timing[2])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) continue
    const body = plainText(lines.slice(index + 1).join('\n'))
    if (body) cues.push({ start: start / 1000, length: (end - start) / 1000, text: body })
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

function timestamp(ms: number) {
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return (
    fields.map((value) => String(value).padStart(2, '0')).join(':') +
    ',' +
    String(ms % 1000).padStart(3, '0')
  )
}

export function formatSrt(cues: Cue[]): string {
  return cues
    .filter(
      (cue) =>
        cue.text.trim() && cue.start >= 0 && cue.length > 0 && Number.isFinite(cue.start + cue.length),
    )
    .sort((a, b) => a.start - b.start)
    .map((cue, index) => {
      const start = Math.round(cue.start * 1000)
      const end = Math.max(start + 1, Math.round((cue.start + cue.length) * 1000))
      const text = cue.text
        .trim()
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r\n?/g, '\n')
        .replace(/\n(?:[ \t]*\n)*/g, '\r\n')
      return [index + 1, timestamp(start) + ' --> ' + timestamp(end), text].join('\r\n')
    })
    .join('\r\n\r\n')
}
