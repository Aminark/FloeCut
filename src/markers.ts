import { frame } from './model'

// Compare on the same frame grid as the ruler. A fixed tolerance can remove
// both neighbours when the playhead is between consecutive frames.
export function toggleMarker(markers: number[], time: number, total: number) {
  const at = Math.min(frame(time), total)
  const match = markers.find((n) => frame(n) === frame(at))
  if (match !== undefined) return markers.filter((n) => n !== match)
  return [...markers, at].sort((a, b) => a - b)
}
