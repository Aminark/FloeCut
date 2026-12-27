import { expect, it } from 'vitest'
import { labelsFor, toggleMarker } from '../src/markers'
import { copyProject, createBackup, readBackup } from '../src/backup'
import { sample } from '../src/model'

it('discards removed titles and whitespace without modifying the original snapshot', () => {
  const markerLabels = { 0: ' Title ', 1: ' ', 2: 'Lost' }
  expect(labelsFor({ markers: [0, 1, 3], markerLabels })).toEqual({ 0: 'Title' })
  expect(labelsFor({ markers: [3], markerLabels })).toBeUndefined()
  expect(markerLabels[2]).toBe('Lost')
})

it('round trips named markers through copies and backups and rejects orphaned labels', async () => {
  const p = sample()
  p.markers = [0, 1 / 30, 4]
  p.markerLabels = { [1 / 30]: '第二帧' }
  const copy = copyProject(p)
  expect(copy.markerLabels).not.toBe(p.markerLabels)
  expect((await readBackup(createBackup(p))).markerLabels).toEqual(p.markerLabels)
  p.markerLabels = { 2: 'Missing' }
  await expect(readBackup(createBackup(p))).rejects.toThrow()
  p.markerLabels = { 4: 'First\nSecond' }
  await expect(readBackup(createBackup(p))).rejects.toThrow()
})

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
