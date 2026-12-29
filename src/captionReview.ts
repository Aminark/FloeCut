import type { Clip } from './model'

export function stepCaption(matches: Clip[], from: string, direction: -1 | 1) {
  if (!matches.length) return
  const i = matches.findIndex((c) => c.id === from)
  if (i < 0) return direction > 0 ? matches[0] : matches.at(-1)
  return matches[(i + direction + matches.length) % matches.length]
}
