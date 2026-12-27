import { expect, it } from 'vitest'
import { chapters, chapterText, labelsFor, mergeChapters, toggleMarker } from '../src/markers'
import { copyProject, createBackup, readBackup } from '../src/backup'
import { sample } from '../src/model'

it('sorts only named chapters in the timeline and preserves precise points on export', () => {
  const source = {
    markers: [3601, 1 / 30, 0, 120, 4000, 4001],
    markerLabels: { 0: 'Start', [1 / 30]: 'Cut', 3601: 'Last', 4000: 'End', 4001: 'Old' },
  }
  const list = chapters(source, 4000)
  expect(list.map((c) => c.end)).toEqual([1 / 30, 3601, 4000])
  expect(chapterText(list, false)).toBe('00:00 Start\n00:00 Cut\n01:00:01 Last')
  expect(chapterText(list, true)).toContain('00:00.033 Cut')
  const restored = mergeChapters({ markers: [] }, chapterText(list, true), 4000)
  expect(chapters(restored.draft!, 4000)).toEqual(list)
})

it('merges pasted chapters by frame, reporting renamed markers and retaining beats', () => {
  const source = { markers: [7, 0, 5], markerLabels: { 0: 'Old' } }
  const input = '\uFEFF00:00 Opening title\r\n00:05 海岸\n\n00:00:01:15 Turn\n1:00:01.5 End'
  const result = mergeChapters(source, input, 4000)
  expect(result).toEqual({
    count: 4,
    replaced: 1,
    draft: {
      markers: [0, 1.5, 5, 7, 3601.5],
      markerLabels: { 0: 'Opening title', 1.5: 'Turn', 5: '海岸', 3601.5: 'End' },
    },
  })
  expect(source.markerLabels[0]).toBe('Old')
})

it.each([
  '00:00.010 Duplicate',
  '00:10 End',
  '00:60 Bad',
  '1:30:60 Test',
  '00:03',
  '00:01 ' + 'a'.repeat(121),
])('rejects the complete list on an invalid line %s', (line) => {
  expect(mergeChapters({ markers: [] }, '00:00 Start\n\n' + line, 10)).toEqual({ error: 3 })
})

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
