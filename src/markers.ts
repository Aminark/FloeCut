import { frame, timecode, type Project } from './model'
import { parsePosition } from './timeInput'

export type MarkerSet = Pick<Project, 'markers' | 'markerLabels'>

export function chapters(source: MarkerSet, total: number) {
  const names = labelsFor(source) ?? {}
  const times = Object.keys(names)
    .map(Number)
    .filter((n) => n < total)
    .sort((a, b) => a - b)
  return times.map((start, i) => ({ start, end: times[i + 1] ?? total, title: names[start] }))
}

// Text is portable to the second. Preserve fractional edit points in the file
// so importing the list again recovers the same 30 fps positions.
export function chapterText(items: ReturnType<typeof chapters>, precise: boolean) {
  return items
    .map(({ start, title }) => {
      const seconds = Math.floor(start)
      const ms = Math.round((start - seconds) * 1000)
      const fraction = precise && ms ? '.' + String(ms).padStart(3, '0') : ''
      return timecode(seconds, false) + fraction + ' ' + title
    })
    .join('\n')
}

export function labelsFor({ markers, markerLabels }: MarkerSet) {
  if (!markerLabels) return
  const kept: Record<number, string> = {}
  for (const at of markers) {
    const title = markerLabels[at]?.trim()
    if (title) kept[at] = title
  }
  return Object.keys(kept).length ? kept : undefined
}

// Compare on the same frame grid as the ruler. A fixed tolerance can remove
// both neighbours when the playhead is between consecutive frames.
export function toggleMarker(markers: number[], time: number, total: number) {
  const at = Math.min(frame(time), total)
  const match = markers.find((n) => frame(n) === frame(at))
  if (match !== undefined) return markers.filter((n) => n !== match)
  return [...markers, at].sort((a, b) => a - b)
}

// A bad line never produces a partial import. Matching positions rename an
// existing marker, so importing a revised list doesn't create duplicate ticks.
export function mergeChapters(source: MarkerSet, input: string, total: number) {
  const markers = new Map(source.markers.map((n) => [frame(n), n]))
  const markerLabels = { ...source.markerLabels }
  const seen = new Set<number>()
  let replaced = 0
  const lines = input.split(/\r\n?|\n/)
  for (const [index, raw] of lines.entries()) {
    if (!raw.trim()) continue
    const match = /^((?:\d+:){1,3}\d{2}(?:\.\d{1,3})?)\s+(.+)$/.exec(raw.trim())
    if (!match || match[2].length > 120) return { error: index + 1 } as const
    const time = parsePosition(match[1], 0, total)
    if (time === undefined || time >= total || seen.has(time)) return { error: index + 1 } as const
    const at = markers.get(time) ?? time
    if (markerLabels[at] && markerLabels[at] !== match[2]) replaced++
    markers.set(time, at)
    markerLabels[at] = match[2]
    seen.add(time)
  }
  if (!seen.size) return { error: 1 } as const
  return {
    count: seen.size,
    replaced,
    draft: { markers: [...markers.values()].sort((a, b) => a - b), markerLabels },
  } as const
}
