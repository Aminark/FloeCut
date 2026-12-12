import { end, lockedTrack, type Clip, type Project, uid } from './model'

export function shiftClips(project: Project, selected: Set<string>, delta: number) {
  const fixed = project.clips.filter((c) => !selected.has(c.id))
  let min = -Infinity,
    max = Infinity
  for (const c of project.clips) {
    if (!selected.has(c.id)) continue
    if (lockedTrack(project, c)) return project.clips
    min = Math.max(min, -c.start)
    for (const neighbor of fixed) {
      if (neighbor.track !== c.track) continue
      if (end(neighbor) <= c.start + 1e-6) min = Math.max(min, end(neighbor) - c.start)
      else if (neighbor.start >= end(c) - 1e-6) max = Math.min(max, neighbor.start - end(c))
    }
  }
  const distance = Math.min(max, Math.max(min, delta))
  if (Math.abs(distance) < 1e-6) return project.clips
  return project.clips.map((c) => (selected.has(c.id) ? { ...c, start: c.start + distance } : c))
}

export function duplicateGroup(p: Project, items: Clip[], at: number) {
  if (items.some((c) => lockedTrack(p, c) || !p.tracks.some((t) => t.id === c.track))) return
  const first = Math.min(...items.map((c) => c.start))
  const span = Math.max(...items.map(end)) - first
  const lanes = new Set(items.map((c) => c.track))
  // Reserve a block on each participating lane, keeping relative timing intact.
  const duplicate = items.map((c) => ({ ...c, id: uid(), start: at + (c.start - first) }))
  const clips = p.clips.map((c) =>
    lanes.has(c.track) && c.start >= at - 1e-6 ? { ...c, start: c.start + span } : c,
  )
  if (clips.some((c) => lanes.has(c.track) && c.start < at && end(c) > at + 1e-6)) return
  return { clips: [...clips, ...duplicate], duplicate }
}

export function removeClips(clips: Clip[], items: Clip[], ripple: boolean) {
  const ids = new Set(items.map((c) => c.id))
  const kept = clips.filter((c) => !ids.has(c.id))
  if (!ripple) return kept
  return kept.map((c) => {
    const gap = items.reduce(
      (n, it) => (it.track === c.track && end(it) <= c.start + 1e-6 ? n + it.length : n),
      0,
    )
    return gap ? { ...c, start: Math.max(0, c.start - gap) } : c
  })
}
