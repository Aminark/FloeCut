import { expect, it } from 'vitest'
import { toggleMarker } from '../src/markers'

it('toggles exactly one neighbour at a sub-frame playhead', () => {
  const markers = [0, 1 / 30]
  expect(toggleMarker(markers, 0.016, 1)).toEqual([1 / 30])
  expect(toggleMarker(markers, 0.017, 1)).toEqual([0])
  expect(markers).toEqual([0, 1 / 30])
})

it('keeps the final marker reachable on a non-frame-aligned timeline', () => {
  const markers = toggleMarker([1, 0], 1.99, 1.99)
  expect(markers).toEqual([0, 1, 1.99])
  expect(toggleMarker(markers, 1.99, 1.99)).toEqual([0, 1])
})
