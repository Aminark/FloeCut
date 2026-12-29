import { afterEach, expect, it } from 'vitest'
import { captionIssue, retimeCaption, stepCaption } from '../src/captionReview'
import { end, makeClip } from '../src/model'
import { pose } from '../src/keyframes'
import { language, setLanguage } from '../src/i18n'

const locale = language()
afterEach(() => setLanguage(locale))

it('flags empty, dense and long captions without counting whitespace or surrogate pairs twice', () => {
  setLanguage('en')
  const issue = (text: string) => captionIssue(makeClip('titles', 0, 1, { text }))
  expect(issue('   ')).toContain('Empty')
  expect(issue('a\nb\nc')).toContain('two lines')
  expect(issue('🌊 '.repeat(20))).toBeUndefined()
  expect(issue('🌊 '.repeat(21))).toContain('20')
  setLanguage('zh')
  expect(issue('   ')).toContain('空字幕')
  expect(issue('海'.repeat(21))).toContain('字符')
})

it('allows abutting cues, retains the other edge and does not push adjacent captions', () => {
  const c = makeClip('titles', 2, 1)
  const rows = [makeClip('titles', 0, 1), c, makeClip('titles', 4, 1)]
  expect(retimeCaption(rows, c, 'start', 1)).toMatchObject({ start: 1, length: 2 })
  expect(retimeCaption(rows, c, 'end', 4)).toMatchObject({ start: 2, length: 2 })
  expect(retimeCaption(rows, c, 'end', 4.001)).toBeUndefined()
  expect(retimeCaption(rows, c, 'start', 0.999)).toBeUndefined()
  expect(retimeCaption(rows, c, 'end', 2.01)).toBeUndefined()
  expect(retimeCaption(rows, c, 'end', Infinity)).toBeUndefined()
  expect(retimeCaption(rows, c, 'start', -1)).toBeUndefined()
  expect(c.start).toBe(2)
  expect(end(c)).toBe(3)
})

it('trims with the timeline’s keyframe interpolation and keeps the other captions untouched', () => {
  const c = makeClip('titles', 1, 2)
  c.keyframes = [pose(c, 0), pose({ ...c, x: 100 }, 2)]
  const next = retimeCaption([c], c, 'start', 2)
  expect(next?.keyframes?.[0]).toMatchObject({ time: 0, x: 50 })
  expect(next?.keyframes?.[1]).toMatchObject({ time: 1, x: 100 })
  expect(c.keyframes[0].x).toBe(0)
})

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
