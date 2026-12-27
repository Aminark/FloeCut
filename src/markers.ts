import { frame, type Project } from './model'

export type MarkerSet = Pick<Project, 'markers' | 'markerLabels'>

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
