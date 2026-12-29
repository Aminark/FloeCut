import { end, trim, type Clip } from './model'
import { t } from './i18n'

export function stepCaption(matches: Clip[], from: string, direction: -1 | 1) {
  if (!matches.length) return
  const i = matches.findIndex((c) => c.id === from)
  if (i < 0) return direction > 0 ? matches[0] : matches.at(-1)
  return matches[(i + direction + matches.length) % matches.length]
}

// These are review hints. A fast line or three deliberate lines must still export.
export function captionIssue(c: Clip) {
  const text = c.text.trim()
  if (!text) return t('空字幕，导出时会跳过', 'Empty caption, skipped on export')
  if (text.split('\n').length > 2) return t('超过两行', 'More than two lines')
  if (Array.from(text.replace(/\s/g, '')).length > 20 * c.length + 1e-7)
    return t('每秒超过 20 个非空白字符', 'More than 20 non-space characters per second')
}

// Use the timeline's keyframe-aware trim, but reject an impossible time rather
// than silently substituting a different one in the numeric editor.
export function retimeCaption(rows: Clip[], c: Clip, edge: 'start' | 'end', seconds: number) {
  if (seconds < 0 || !Number.isSafeInteger(Math.round(seconds * 1000))) return
  const start = edge === 'start' ? seconds : c.start
  const stop = edge === 'end' ? seconds : end(c)
  if (stop - start < 1 / 30 - 1e-7) return
  const next = trim(c, edge === 'start' ? 'left' : 'right', seconds, undefined, rows)
  if (Math.abs(next.start - start) > 1e-7 || Math.abs(end(next) - stop) > 1e-7) return
  return next
}
