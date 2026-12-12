import { describe, expect, it } from 'vitest'
import { blankProject, makeClip, type Asset } from '../src/model'
import { fitSpeech, speechLines, textResult, voiceResult } from '../src/voiceTracks'

const lines = [
  { start: 7.25, length: 1, text: '第一句' },
  { start: 9, length: 2, text: '第二句' },
]

describe('speech editing', () => {
  it('places relative timestamps on the timeline and clamps the final cue', () => {
    const segments = [
      { start: 0, end: 1, text: ' 第一句 ' },
      { start: 1.75, end: 30, text: '第二句' },
      { start: 4, end: 5, text: 'outside' },
    ]
    expect(speechLines(segments, { start: 7.25, end: 11 })).toEqual(lines)
  })

  it('keeps long speech segments readable without moving their start or end', () => {
    const text = 'A very long caption that spans several seconds and should be split into multiple lines'
    const split = speechLines([{ start: 1, end: 6, text }], { start: 3, end: 10 })
    expect(split.length).toBeGreaterThan(1)
    expect(split[0].start).toBe(4)
    const last = split.at(-1)!
    expect(last.start + last.length).toBeCloseTo(9)
    expect(split.map((s) => s.text).join(' ')).toBe(text)
  })

  it('keeps the source text on its own track when adding a translation', () => {
    const p = blankProject()
    const title = makeClip('titles', 7, 6, { text: 'Original', y: 260 })
    p.clips.push(title)
    const output = textResult(p, lines, 'Chinese')
    expect(p.clips).toEqual([title])
    expect(output.first.track).toBe(output.tracks[0].id)
    expect(output.tracks[0].name).toBe('Chinese')
    expect(output.first.y).toBeLessThan(title.y)
    expect(output.clips.slice(1).map((c) => c.text)).toEqual(['第一句', '第二句'])
    expect(output.clips[0]).toBe(title)
  })

  it('uses silence between cues before speeding up and keeps the final end fixed', () => {
    expect(fitSpeech(lines, [1.25, 3])).toEqual([
      { start: 7.25, rate: 1, length: 1.25 },
      { start: 9, rate: 1.5, length: 2 },
    ])
    expect(fitSpeech(lines, [3.5, 1])[0]).toEqual({ start: 7.25, rate: 2, length: 1.75 })
  })

  it('accepts a recording that fits exactly at 4× between fractional timestamps', () => {
    const cues = [
      { start: 1.1, length: 0.1, text: '甲' },
      { start: 1.2, length: 1, text: '乙' },
    ]
    const [first] = fitSpeech(cues, [0.4, 1])
    expect(first.rate).toBe(4)
    expect(first.start + first.length).toBe(cues[1].start)
    expect(() => fitSpeech(cues, [0.40001, 1])).toThrow()
  })

  it.each([[], [0, 2], [2, Infinity], [1, 8.1], [NaN, 2]])(
    'rejects invalid audio durations %#',
    (...durations) => {
      expect(() => fitSpeech(lines, durations)).toThrow()
    },
  )

  it('inserts editable, individually timed voice clips without touching existing audio', () => {
    const project = blankProject()
    const assets: Asset[] = lines.map((line, i) => ({
      id: String(i),
      kind: 'audio',
      name: i + '.wav',
      src: 'blob:' + i,
      duration: line.length,
    }))
    const result = voiceResult(project, lines, assets)
    expect(result.assets).toEqual(assets)
    expect(result.tracks.at(-1)?.kind).toBe('audio')
    expect(result.clips.map((c) => [c.track, c.asset, c.start])).toEqual(
      lines.map((line, i) => [result.tracks.at(-1)?.id, assets[i].id, line.start]),
    )
    expect(project.assets).toHaveLength(0)
    expect(project.tracks).toHaveLength(3)
  })
})
