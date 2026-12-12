import { clamp, dimensions, end, makeClip, uid, type Project, type Track } from './model'
import { t } from './i18n'
import { findPauses, type Signal } from './roughAudio'

export type Span = { start: number; end: number }
export type Line = { start: number; length: number; text: string }

// 拉丁字母按半宽估算，英文单词优先整体换到下一句。
const width = (s: string) => Array.from(s).reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? 1 : 2), 0)

export function sentences(input: string, punctuation = true) {
  const lines: string[] = []
  // 保留句末引号、数字中的千分位逗号和小数点。
  const text = punctuation
    ? input.replace(/(?:[。！？!?；;、，]+|(?<!\d),|,(?!\d)|\.(?=[\s"”’]|$))[”’"》」』)）]*/gu, '$&\n')
    : input
  const groups = text.trim().split(/[\r\n]+/)
  for (const s of groups) {
    let row = ''
    for (const tok of s.trim().match(/[\w'-]{1,40}|./gu) ?? []) {
      if (width(row) + width(tok) > 44 && !/^[。！？!?；;、，,”’》」』)）.]/u.test(tok)) {
        if (row.trim()) lines.push(row.trim())
        row = ''
      }
      row += tok
    }
    if (row.trim()) lines.push(row.trim())
  }
  return lines
}

export function spokenSpans(signal: Signal, start: number) {
  if (!signal.levels.some((x) => x >= 10 ** (-38 / 20))) return []
  const spans: Span[] = []
  let cursor = 0
  for (const gap of findPauses(signal, -38, 0.35, 0.06)) {
    if (gap.start > cursor) spans.push({ start: start + cursor, end: start + gap.start })
    cursor = gap.stop
  }
  if (cursor < signal.length) spans.push({ start: start + cursor, end: start + signal.length })
  return spans
}

export function manualTiming(lines: string[], range: Span, taps: number[]) {
  if (lines.length !== taps.length + 1) return []
  const times = [range.start, ...taps, range.end]
  const cues = lines.map((text, i) => ({ text, start: times[i], length: times[i + 1] - times[i] }))
  return cues.every((c) => c.length >= 1 / 30 - 1e-6) ? cues : []
}

// 只对有声的帧分配字数。分界尽量贴合停顿，切点两边分别落在前一句尾和后一句头。
export function timeScript(lines: string[], ranges: Span[], equal = false): Line[] {
  if (!lines.length) return []
  let frames = 0
  const pieces = ranges
    .map((span) => {
      const count = Math.floor((span.end - span.start) * 30 + 1e-6)
      const piece = { ...span, first: frames, limit: frames + count }
      frames += count
      return piece
    })
    .filter((p) => p.limit > p.first)
  if (frames < lines.length) return []
  if (pieces.length === lines.length)
    return pieces.map((p, i) => ({ text: lines[i], start: p.start, length: p.end - p.start }))
  const weights = lines.map((s) => (equal ? 1 : Math.max(4, width(s))))
  const total = weights.reduce((n, v) => n + v, 0)
  const minimum = Math.min(10, Math.floor(frames / lines.length))
  let cursor = 0,
    cumulative = 0,
    index = 0
  return lines.map((text, i) => {
    const first = pieces[index]
    const start = first.start + (cursor - first.first) / 30
    cumulative += weights[i]
    const target = minimum * (i + 1) + ((frames - minimum * lines.length) * cumulative) / total
    const min = cursor + minimum
    const max = frames - minimum * (lines.length - i - 1)
    let next = i === lines.length - 1 ? frames : clamp(Math.round(target), min, max)
    let distance = Math.min(12, (next - cursor) * 0.4)
    for (
      let j = index;
      j < pieces.length && pieces[j].limit <= target + distance && i < lines.length - 1;
      j++
    ) {
      const boundary = pieces[j].limit
      if (boundary < min || boundary > max || Math.abs(boundary - target) > distance) continue
      next = boundary
      distance = Math.abs(boundary - target)
    }
    while (pieces[index].limit < next) index++
    const last = pieces[index]
    const stop = next === last.limit ? last.end : last.start + (next - last.first) / 30
    if (next === last.limit) index++
    cursor = next
    return { text, start, length: stop - start }
  })
}

export function captionTrack(project: Project, cues: Line[]) {
  const track: Track = { id: uid(), kind: 'text', name: t('文稿字幕', 'Script captions') }
  const [w, h] = dimensions(project.ratio)
  const height = (1280 * h) / w
  let y = Math.round(height * 0.36)
  const visible = new Set(project.tracks.filter((t) => t.kind === 'text' && !t.hidden).map((t) => t.id))
  const occupied = project.clips.filter(
    (c) =>
      visible.has(c.track) && cues.some((cue) => cue.start < end(c) && cue.start + cue.length > c.start),
  )
  while (
    y > -height * 0.36 &&
    occupied.some((c) => Math.abs(c.y - y) < 30 + ((c.size * c.scale) / 100) * 0.75)
  )
    y -= 72
  const clips = cues.map((c) =>
    makeClip(track.id, c.start, c.length, {
      y: Math.max(y, -height * 0.36),
      size: 42,
      backing: true,
      bold: false,
      text: c.text,
    }),
  )
  return { tracks: [track, ...project.tracks], clips: [...project.clips, ...clips], first: clips[0] }
}
