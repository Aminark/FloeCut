import { expect, it } from 'vitest'
import { stepCaption } from '../src/captionReview'
import { makeClip } from '../src/model'

it('starts at the first or last text match and wraps without sorting or editing the track', () => {
  const a = makeClip('titles', 1, 1, { text: 'One day' })
  const b = makeClip('titles', 4, 1, { text: 'Next day' })
  const hits = [a, b]
  expect(stepCaption(hits, '', 1)).toBe(a)
  expect(stepCaption(hits, '', -1)).toBe(b)
  expect(stepCaption(hits, a.id, 1)).toBe(b)
  expect(stepCaption(hits, b.id, 1)).toBe(a)
  expect(stepCaption(hits, a.id, -1)).toBe(b)
  expect(stepCaption([b], b.id, 1)).toBe(b)
  expect(stepCaption([], a.id, -1)).toBeUndefined()
  expect(hits).toEqual([a, b])
})
