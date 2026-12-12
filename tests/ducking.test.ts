import { describe, expect, it, vi } from 'vitest'
import * as audio from '../src/audio'
import {
  analyzeSpeech,
  buildDuckingKeyframes,
  detectSpeech,
  duckingEdits,
  duckingSummary,
  mergeSpeechSpans,
  resetTargetVolume,
  speechSignal,
} from '../src/ducking'
import { evaluateClip, pose } from '../src/keyframes'
import { blankProject, makeClip, type Asset, type Clip } from '../src/model'
import { anchoredZoom, marqueeIntersects } from '../src/Timeline'

function pcm(...channels: Float32Array<ArrayBuffer>[]) {
  return {
    sampleRate: 1000,
    length: channels[0].length,
    numberOfChannels: channels.length,
    getChannelData: (channel: number) => channels[channel],
  }
}

describe('speech analysis', () => {
  it('ignores silence, muted clips, and selections past the end of the audio stream', () => {
    const c = makeClip('main', 3, 2)
    const samples = new Float32Array(2000)
    expect(detectSpeech([speechSignal(pcm(samples), c)])).toEqual([])
    samples.fill(0.5)
    expect(detectSpeech([speechSignal(pcm(samples), { ...c, volume: 0 })])).toEqual([])
    expect(detectSpeech([speechSignal(pcm(samples), { ...c, offset: 2 })])).toEqual([])
  })

  it('measures the loudest channel within the trim and maps rate and offset to project seconds', () => {
    const left = new Float32Array(8000)
    const right = left.slice().fill(0.5, 0, 900).fill(0.3, 1500, 3000).fill(0.4, 5000)
    const clip = makeClip('main', 8, 2.5, { offset: 1, rate: 2 })
    expect(detectSpeech([speechSignal(pcm(left, right), clip)])).toEqual([
      { start: 8.25, end: 9 },
      { start: 10, end: 10.5 },
    ])
  })

  it('handles slow motion, a partial final window, and threshold changes without decoding again', () => {
    const samples = new Float32Array(1003).fill(0.1, 250)
    const clip = makeClip('voice', 0, 3, { rate: 0.5, volume: 50 })
    const signal = speechSignal(pcm(samples), clip)
    expect(detectSpeech([signal], { threshold: -25 })).toEqual([])
    const spans = detectSpeech([signal], { threshold: -28 })
    expect(spans).toHaveLength(1)
    expect(spans[0].start).toBe(0.5)
    expect(spans[0].end).toBeCloseTo(2.006, 5)
  })

  it('honors source volume automation, including silent sections', () => {
    const c = makeClip('voice', 2, 2, { easing: 'hold' })
    c.keyframes = [pose(c, 0), { ...pose(c, 1), volume: 0 }]
    const signal = speechSignal(pcm(new Float32Array(2000).fill(0.5)), c)
    expect(detectSpeech([signal])).toEqual([{ start: 2, end: 3 }])
  })

  it('bridges gaps shorter than hold inside and across clips in any order', () => {
    const samples = new Float32Array(2000).fill(0.2, 0, 400).fill(0.2, 600, 1000).fill(0.2, 1500)
    const first = speechSignal(pcm(samples), makeClip('main', 2, 2))
    const second = speechSignal(pcm(samples), makeClip('voice', 4.25, 0.4))
    expect(detectSpeech([second, first])).toEqual([
      { start: 2, end: 3 },
      { start: 3.5, end: 4.65 },
    ])
    expect(detectSpeech([first, second], { hold: 0.15 })).toHaveLength(4)
    expect(detectSpeech([first, second], { hold: 0.6 })).toEqual([{ start: 2, end: 4.65 }])
  })

  it('decodes a split recording once, skips muted audio and tolerates videos without audio', async () => {
    const recording: Asset = { id: 'a', name: 'Voice', kind: 'audio', duration: 3, src: 'voice' }
    const video: Asset = { ...recording, id: 'v', kind: 'video', src: 'silent' }
    const decode = vi
      .spyOn(audio, 'decodeSound')
      .mockRejectedValueOnce(new Error('No audio'))
      .mockResolvedValueOnce(pcm(new Float32Array(3000).fill(0.25)) as AudioBuffer)
    try {
      const { signals, skipped } = await analyzeSpeech([
        { asset: video, clip: makeClip('main', 0, 2) },
        { asset: recording, clip: makeClip('voice', 2, 1) },
        { asset: recording, clip: makeClip('voice', 3, 1, { offset: 2 }) },
        { asset: { ...recording, id: 'mute' }, clip: makeClip('voice', 4, 1, { volume: 0 }) },
      ])
      expect(skipped).toBe(1)
      expect(decode).toHaveBeenCalledTimes(2)
      expect(detectSpeech(signals)).toEqual([{ start: 2, end: 4 }])
    } finally {
      decode.mockRestore()
    }
  })
})

describe('ducking keyframes', () => {
  const music = () => makeClip('music', 10, 6, { volume: 80 })
  const speech = [{ start: 12, end: 14 }]

  it('ramps down before speech, holds the relative level, and returns to the base volume', () => {
    const c = music()
    const keyframes = buildDuckingKeyframes(c, speech)
    const level = (time: number) => evaluateClip({ ...c, keyframes }, time).volume
    expect(keyframes.map((k) => k.time)).toEqual([0, 1.75, 2, 4, 4.45, 6])
    expect(level(1.75)).toBeCloseTo(80)
    expect(level(1.875)).toBeCloseTo(50)
    expect(level(2)).toBeCloseTo(20)
    expect(level(3)).toBeCloseTo(20)
    expect(level(4)).toBeCloseTo(20)
    expect(level(4.225)).toBeCloseTo(50)
    expect(level(5)).toBeCloseTo(80)
    expect(c.keyframes).toBeUndefined()
  })

  it.each([
    [-40, 0],
    [0, 0],
    [25, 20],
    [90, 72],
    [300, 72],
  ])('clamps duck level %s%% relative to the base', (duckLevel, expected) => {
    const keys = buildDuckingKeyframes(music(), speech, { duckLevel })
    expect(Math.min(...keys.map((k) => k.volume))).toBe(expected)
  })

  it('merges overlapping and nested speech, without mutating inputs or pumping between words', () => {
    const spans = [
      { start: 13, end: 14 },
      { start: 11, end: 12 },
      { start: 11.25, end: 11.75 },
      { start: 12.2, end: 13.6 },
    ]
    const merged = mergeSpeechSpans(spans)
    expect(merged).toEqual([{ start: 11, end: 14 }])
    expect(spans[0]).toEqual({ start: 13, end: 14 })
    expect(spans[1].end).toBe(12)
    expect(buildDuckingKeyframes(music(), spans)).toEqual(buildDuckingKeyframes(music(), merged))
  })

  it('limits recovery when release and attack overlap in a gap longer than hold', () => {
    const c = music()
    const keyframes = buildDuckingKeyframes(
      c,
      [
        { start: 11, end: 12 },
        { start: 12.5, end: 14 },
      ],
      {
        attack: 0.5,
        release: 0.5,
        hold: 0.2,
      },
    )
    const gap = keyframes.filter((k) => k.time > 2 && k.time < 2.5)
    expect(gap).toHaveLength(1)
    expect(gap[0]).toMatchObject({ time: 2.25, volume: 50 })
  })

  it('clips at both target boundaries without inserting a loud frame during speech', () => {
    const c = music()
    const keys = buildDuckingKeyframes(c, [
      { start: 8, end: 11 },
      { start: 15, end: 18 },
    ])
    expect(keys.at(0)).toMatchObject({ time: 0, volume: 20 })
    expect(keys.at(-1)).toMatchObject({ time: 6, volume: 20 })
    expect(keys.every((k) => k.time >= 0 && k.time <= c.length)).toBe(true)
    expect(buildDuckingKeyframes(c, [{ start: 0, end: 30 }]).map((k) => k.volume)).toEqual([20, 20])
    expect(
      buildDuckingKeyframes(c, [
        { start: 1, end: 3 },
        { start: 20, end: 23 },
      ]),
    ).toEqual([])
  })

  it('starts and ends at the correct gain partway through a ramp', () => {
    const keys = buildDuckingKeyframes(music(), [{ start: 10.125, end: 15.75 }], { release: 0.5 })
    expect(keys[0].volume).toBeCloseTo(50)
    expect(keys.at(-1)?.volume).toBeCloseTo(50)
  })

  it('keeps ramps continuous across cuts in the selected music track', () => {
    const clips = [makeClip('music', 0, 2), makeClip('music', 2, 2), makeClip('music', 4, 2)]
    const keys = clips.map((clip) =>
      buildDuckingKeyframes(clip, [{ start: 2.125, end: 3.75 }], { release: 0.5 }),
    )
    expect(keys[0].at(-1)?.volume).toBeCloseTo(62.5)
    expect(keys[1][0].volume).toBeCloseTo(62.5)
    expect(keys[1].at(-1)?.volume).toBeCloseTo(62.5)
    expect(keys[2][0].volume).toBeCloseTo(62.5)
  })

  it('samples a fade without changing hold interpolation for animation', () => {
    const c: Clip = { ...music(), easing: 'hold' }
    c.keyframes = [pose(c, 0), { ...pose(c, 1.9), x: 25 }]
    const keyframes = buildDuckingKeyframes(c, speech)
    const at = (time: number) => evaluateClip({ ...c, keyframes }, time)
    expect(at(1.88).x).toBe(0)
    expect(at(1.9).x).toBe(25)
    expect(at(1.88).volume).toBeLessThan(60)
    expect(at(1.88).volume).toBeGreaterThan(40)
    expect(at(2).volume).toBeCloseTo(20)
    for (let i = 1; i < keyframes.length; i++)
      expect(keyframes[i].time - keyframes[i - 1].time).toBeGreaterThanOrEqual(1 / 60 - 1e-7)
  })

  it('evaluates every visual channel, retains original poses, and prefers their time over near duplicates', () => {
    const c: Clip = { ...music(), easing: 'smooth' }
    c.keyframes = [
      pose(c, 0),
      { ...pose(c, 2.005), x: -25, y: 50, scale: 125, rotation: 35, opacity: 45, volume: 14 },
      { ...pose(c, 5), x: 100, y: -10, scale: 78, rotation: 10, opacity: 80, volume: 46 },
    ]
    const keys = buildDuckingKeyframes(c, speech)
    expect(keys.some((k) => k.time === 2.005)).toBe(true)
    expect(keys.some((k) => k.time === 5)).toBe(true)
    for (const [i, key] of keys.entries()) {
      if (i) expect(key.time - keys[i - 1].time).toBeGreaterThanOrEqual(1 / 60 - 1e-7)
      const original = pose(evaluateClip(c, key.time), key.time)
      expect(key).toEqual({ ...original, volume: key.volume })
    }
    expect(c.keyframes[1].volume).toBe(14)
    const reset = resetTargetVolume({ ...c, keyframes: keys })
    expect(reset.keyframes).toEqual(keys.map((key) => ({ ...key, volume: 80 })))
    expect(reset.easing).toBe('smooth')
  })

  it('removes volume-only automation on reset, and reapplying does not accumulate old ramps', () => {
    const c = music()
    const ducked = { ...c, keyframes: buildDuckingKeyframes(c, speech) }
    const options = { attack: 1, release: 0.1, duckLevel: 50 }
    expect(buildDuckingKeyframes(ducked, speech, options)).toEqual(
      buildDuckingKeyframes(c, speech, options),
    )
    expect(resetTargetVolume(ducked)).toEqual(c)
    expect(buildDuckingKeyframes(ducked, [])).toBe(ducked.keyframes)
    expect(buildDuckingKeyframes({ ...c, volume: 0 }, speech)).toEqual([])
  })

  it('counts speech only over the target music, excluding track gaps and double counting', () => {
    const targets = [makeClip('music', 5, 2), makeClip('music', 7, 1), makeClip('music', 10, 2)]
    const spans = [
      { start: 6, end: 11 },
      { start: 18, end: 20 },
      { start: 6.5, end: 7.5 },
    ]
    expect(duckingSummary(targets, spans)).toEqual({ count: 2, seconds: 3, coverage: 0.6 })
    expect(duckingSummary([], spans)).toEqual({ count: 0, seconds: 0, coverage: 0 })
  })

  it('batches track edits, skips unchanged results, and prevents apply and reset on locked music', () => {
    const project = blankProject()
    const voice = makeClip('main', 12, 2)
    const targets = [makeClip('music', 10, 3), makeClip('music', 13, 4)]
    project.clips = [voice, ...targets]
    const plan = (items: Clip[]) => new Map(items.map((c) => [c, buildDuckingKeyframes(c, speech)]))
    const preview = plan(targets)
    const clips = duckingEdits(project, targets, preview)!
    expect(clips[0]).toBe(voice)
    expect(clips.slice(1).every((c) => c.keyframes?.length)).toBe(true)
    expect(targets.every((c) => !c.keyframes)).toBe(true)
    const applied = { ...project, clips }
    const updated = clips.slice(1)
    expect(duckingEdits(applied, updated, plan(updated))).toBeUndefined()
    expect(duckingEdits(applied, updated)).toEqual(project.clips)
    project.tracks.find((track) => track.id === 'music')!.locked = true
    expect(duckingEdits(project, targets, preview)).toBeUndefined()
    expect(duckingEdits(applied, updated)).toBeUndefined()
  })
})

describe('timeline pointer math', () => {
  it('keeps the same project second under a pointer during successive zooms on a scrolled lane', () => {
    const x = 313
    const base = 42
    let view = { zoom: 2, scrollLeft: 417 }
    const at = () => (view.scrollLeft + x) / (base * view.zoom)
    const time = at()
    for (const delta of [-100, -4.5, -8, 60, 52.5]) {
      const before = view.zoom
      view = anchoredZoom(view.zoom, view.scrollLeft, x, delta)
      expect(Math.sign(view.zoom - before)).toBe(-Math.sign(delta))
      expect(at()).toBeCloseTo(time, 8)
    }
  })

  it('clamps zoom and prevents negative scrolling at the start of the timeline', () => {
    expect(anchoredZoom(1, 0, 120, 5000)).toEqual({ zoom: 0.5, scrollLeft: 0 })
    expect(anchoredZoom(4, 100, 150, -5000)).toEqual({ zoom: 8, scrollLeft: 350 })
    expect(anchoredZoom(2, 100, 0, 0)).toEqual({ zoom: 2, scrollLeft: 100 })
  })

  it('includes partial and full intersections and thin drags, and excludes gaps on either axis', () => {
    const clip = { left: 20, right: 80, top: 40, bottom: 100 }
    expect(marqueeIntersects(clip, { left: 0, right: 30, top: 90, bottom: 120 })).toBe(true)
    expect(marqueeIntersects(clip, { left: 0, right: 90, top: 0, bottom: 110 })).toBe(true)
    expect(marqueeIntersects(clip, { left: 40, right: 40, top: 20, bottom: 110 })).toBe(true)
    expect(marqueeIntersects(clip, { left: 0, right: 20, top: 70, bottom: 70 })).toBe(true)
    expect(marqueeIntersects(clip, { ...clip, top: 101, bottom: 110 })).toBe(false)
    expect(marqueeIntersects(clip, { ...clip, left: 0, right: 19 })).toBe(false)
  })
})
