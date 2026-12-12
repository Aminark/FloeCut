import { afterEach, expect, it, vi } from 'vitest'
import { renderSound } from '../src/audio'
import { current, update } from '../src/editor'
import * as recorder from '../src/export'
import { pose } from '../src/keyframes'
import { blankProject, makeClip } from '../src/model'
import { attach, renderFile } from '../src/player'
import { exportWebCodecs, mixProjectAudio, probeOfflineFormats, videoFormats } from '../src/webcodecs'

const initial = current()
afterEach(() => {
  update(initial)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// Leave both muxers real. They check the chunk's prototype and copy its payload.
class Chunk {
  byteLength = 5
  constructor(
    readonly timestamp: number,
    readonly duration: number,
    readonly type: 'key' | 'delta',
  ) {}
  copyTo(bytes: Uint8Array) {
    bytes.set([0, 0, 0, 1, 0x65])
  }
}

function codecs(videoOffset = 0, description = new Uint8Array([1, 100, 0, 40])) {
  const frames: Frame[] = []
  const samples: Samples[] = []
  const closeVideo = vi.fn()
  const closeAudio = vi.fn()
  class Frame {
    close = vi.fn()
    keyFrame = false
    constructor(
      _: HTMLCanvasElement,
      readonly init: VideoFrameInit,
    ) {
      frames.push(this)
    }
  }
  class Samples {
    close = vi.fn()
    constructor(readonly init: AudioDataInit) {
      samples.push(this)
    }
  }
  class Video extends EventTarget {
    static isConfigSupported = vi.fn(async (config: VideoEncoderConfig) => ({ config, supported: true }))
    encodeQueueSize = 0
    close = closeVideo
    config!: VideoEncoderConfig
    constructor(readonly callbacks: VideoEncoderInit) {
      super()
    }
    configure(config: VideoEncoderConfig) {
      this.config = config
    }
    encode(frame: Frame, options?: VideoEncoderEncodeOptions) {
      frame.keyFrame = !!options?.keyFrame
      const { timestamp, duration } = frame.init
      const chunk = new Chunk(timestamp! + videoOffset, duration!, frame.keyFrame ? 'key' : 'delta')
      const decoderConfig = { codec: this.config.codec, description }
      this.callbacks.output(chunk, timestamp === 0 ? { decoderConfig } : undefined)
    }
    async flush() {}
  }
  class Audio extends EventTarget {
    static isConfigSupported = vi.fn(async (config: AudioEncoderConfig) => ({ config, supported: true }))
    encodeQueueSize = 0
    close = closeAudio
    config!: AudioEncoderConfig
    constructor(readonly callbacks: AudioEncoderInit) {
      super()
    }
    configure(config: AudioEncoderConfig) {
      this.config = config
    }
    encode({ init }: Samples) {
      const duration = Math.round((init.numberOfFrames * 1e6) / init.sampleRate)
      // Simulate encoder priming before the first sample.
      const chunk = new Chunk(init.timestamp - 6500, duration, 'key')
      const decoderConfig = { ...this.config, description: new Uint8Array([0x11, 0x90]) }
      this.callbacks.output(chunk, init.timestamp === 0 ? { decoderConfig } : undefined)
    }
    async flush() {}
  }
  vi.stubGlobal('VideoEncoder', Video)
  vi.stubGlobal('VideoFrame', Frame)
  vi.stubGlobal('AudioEncoder', Audio)
  vi.stubGlobal('AudioData', Samples)
  vi.stubGlobal('EncodedVideoChunk', Chunk)
  vi.stubGlobal('EncodedAudioChunk', Chunk)
  return { Video, Audio, frames, samples, closeVideo, closeAudio }
}

function options(format: 'mp4' | 'webm' = 'mp4') {
  return {
    canvas: { width: 640, height: 360 } as HTMLCanvasElement,
    project: blankProject(),
    range: { start: 2, end: 4.1 },
    fps: 30,
    format,
    signal: new AbortController().signal,
    drawFrame: vi.fn(async (_time: number) => {}),
    onProgress: vi.fn((_progress: number) => {}),
  }
}

it.each(['VideoEncoder', 'VideoFrame'])('reports no offline formats without %s', async (name) => {
  codecs()
  vi.stubGlobal(name, undefined)
  expect(await probeOfflineFormats()).toEqual({})
  await expect(exportWebCodecs(options())).rejects.toThrow()
})

it('tries alternate profiles, tolerates rejected probes and caches per output setting', async () => {
  const { Video, Audio } = codecs()
  Video.isConfigSupported.mockImplementation(async (config) => {
    if (config.codec === 'avc1.640028') throw new Error('Unsupported profile')
    return { config, supported: ['avc1.420028', 'vp8'].includes(config.codec) }
  })
  Audio.isConfigSupported.mockImplementation(async (config) => ({
    config,
    supported: config.codec === 'opus',
  }))
  const [first, second] = await Promise.all([probeOfflineFormats(), probeOfflineFormats()])
  expect(first).toEqual(second)
  expect(first.mp4?.video.codec).toBe('avc1.420028')
  expect(first.mp4?.audio).toBeUndefined()
  expect(first.webm?.video.codec).toBe('vp8')
  expect(first.webm?.audio?.codec).toBe('opus')
  expect(Video.isConfigSupported).toHaveBeenCalledTimes(5)
  const smaller = await probeOfflineFormats(640, 360, 24)
  expect(smaller.webm?.video).toMatchObject({ width: 640, height: 360, framerate: 24 })
})

it('omits unsupported video formats even if audio is supported', async () => {
  const { Video } = codecs()
  Video.isConfigSupported.mockImplementation(async (config) => ({ config, supported: false }))
  expect(await probeOfflineFormats()).toEqual({})
})

it.each([
  [1920, 1080, 60, '2a', 41],
  [2560, 1440, 30, '32', 50],
  [1440, 2560, 60, '33', 50],
  [3840, 2160, 30, '33', 50],
  [2160, 3840, 60, '34', 51],
  [5040, 2160, 60, '3c', 60],
] as const)('chooses valid levels and bitrate for %i × %i at %i fps', async (w, h, fps, avc, vp9) => {
  codecs()
  const formats = await probeOfflineFormats(w, h, fps)
  const bitrate = Math.round(w * h * fps * 0.18)
  expect(formats.mp4?.video).toMatchObject({ codec: 'avc1.6400' + avc, bitrate })
  expect(formats.webm?.video).toMatchObject({ codec: `vp09.00.${vp9}.08`, bitrate })
})

it('caps high-quality 4K60 and probes the same AVC level for real-time recording', async () => {
  codecs()
  const isTypeSupported = vi.fn(() => true)
  vi.stubGlobal('MediaRecorder', { isTypeSupported })
  vi.stubGlobal(
    'HTMLCanvasElement',
    class {
      captureStream() {}
    },
  )
  const formats = await probeOfflineFormats(3840, 2160, 60, 1.7)
  expect(formats.mp4?.video).toMatchObject({ bitrate: 120_000_000, codec: 'avc1.640034' })
  expect(recorder.availableFormats(3840, 2160, 60, 1.7)).toEqual(['mp4', 'webm'])
  expect(isTypeSupported).toHaveBeenCalledWith('video/mp4;codecs=avc1.420034,mp4a.40.2')
})

it('prefers a format that can carry sound and flags silent choices for the selected range', async () => {
  const { Audio } = codecs()
  Audio.isConfigSupported.mockImplementation(async (config) => ({
    config,
    supported: config.codec === 'opus',
  }))
  const offline = await probeOfflineFormats()
  expect(videoFormats(offline, [], true)).toEqual({
    formats: ['mp4', 'webm'],
    preferred: 'webm',
    silent: ['mp4'],
  })
  expect(videoFormats(offline, ['mp4'], true)).toMatchObject({ preferred: 'webm', silent: [] })
  expect(videoFormats(offline, [], false)).toMatchObject({ preferred: 'mp4', silent: [] })
  const silent = { mp4: offline.mp4 }
  expect(videoFormats(silent, ['webm'], true)).toMatchObject({ preferred: 'webm', silent: ['mp4'] })
  expect(videoFormats(silent, ['mp4'], true)).toMatchObject({ preferred: 'mp4', silent: [] })
  expect(videoFormats(silent, [], true)).toMatchObject({ preferred: 'mp4', silent: ['mp4'] })
})

it('requires a working support probe for each encoder', async () => {
  const { Video, Audio } = codecs()
  expect((await probeOfflineFormats()).mp4?.audio).toBeDefined()
  Object.defineProperty(Audio, 'isConfigSupported', { value: undefined })
  expect((await probeOfflineFormats()).mp4?.audio).toBeUndefined()
  Object.defineProperty(Video, 'isConfigSupported', { value: undefined })
  expect(await probeOfflineFormats()).toEqual({})
})

it.each(['AudioEncoder', 'AudioData'])('still advertises video without %s', async (name) => {
  codecs()
  vi.stubGlobal(name, undefined)
  const formats = await probeOfflineFormats()
  expect(formats.mp4?.video.codec).toBe('avc1.640028')
  expect(formats.webm?.video.codec).toBe('vp09.00.31.08')
  expect(formats.mp4?.audio).toBeUndefined()
  expect(formats.webm?.audio).toBeUndefined()
})

it('draws the range in order while hidden and timestamps video relative to its first frame', async () => {
  const { frames, closeVideo, samples } = codecs()
  vi.stubGlobal('document', { hidden: true })
  const opts = options()
  await exportWebCodecs(opts)
  expect(frames).toHaveLength(63)
  expect(opts.drawFrame).toHaveBeenCalledTimes(63)
  frames.forEach(({ init, keyFrame, close }, i) => {
    expect(opts.drawFrame.mock.calls[i][0]).toBeCloseTo(2 + i / 30, 9)
    expect(init.timestamp).toBe(Math.round((i * 1e6) / 30))
    expect(init.timestamp! + init.duration!).toBe(Math.round(((i + 1) * 1e6) / 30))
    expect(keyFrame).toBe(i % 60 === 0)
    expect(close).toHaveBeenCalledOnce()
  })
  const progress = opts.onProgress.mock.calls.map(([p]) => p)
  expect(progress.length).toBeGreaterThan(1)
  expect(progress.every((p, i) => p >= (progress[i - 1] ?? 0) && p <= 1)).toBe(true)
  expect(progress.at(-1)).toBe(1)
  expect(closeVideo).toHaveBeenCalledOnce()
  expect(samples).toHaveLength(0)
})

it('waits for the encoder to drain before submitting the next frame', async () => {
  const { Video } = codecs()
  const encode = Video.prototype.encode
  vi.spyOn(Video.prototype, 'encode').mockImplementation(function (
    this: InstanceType<typeof Video>,
    frame,
    opts,
  ) {
    expect(this.encodeQueueSize).toBeLessThanOrEqual(8)
    encode.call(this, frame, opts)
    if (frame.init.timestamp !== 0) return
    this.encodeQueueSize = 9
    setTimeout(() => {
      this.encodeQueueSize = 0
      this.dispatchEvent(new Event('dequeue'))
    }, 0)
  })
  await exportWebCodecs(options())
  expect(Video.prototype.encode).toHaveBeenCalledTimes(63)
})

it('closes the current frame and encoder if encode throws', async () => {
  const { Video, frames, closeVideo } = codecs()
  vi.spyOn(Video.prototype, 'encode').mockImplementationOnce(() => {
    throw new Error('Encoder failed')
  })
  await expect(exportWebCodecs(options())).rejects.toThrow('Encoder failed')
  expect(frames[0].close).toHaveBeenCalledOnce()
  expect(closeVideo).toHaveBeenCalledOnce()
})

it('honors cancellation before starting and during an asynchronous draw', async () => {
  const { frames, closeVideo } = codecs()
  const ctrl = new AbortController()
  const opts = { ...options(), signal: ctrl.signal }
  opts.drawFrame.mockImplementation(async (time) => {
    if (time > 2) ctrl.abort(new Error('cancelled'))
  })
  await expect(exportWebCodecs(opts)).rejects.toThrow('cancelled')
  await expect(exportWebCodecs(opts)).rejects.toThrow('cancelled')
  expect(frames).toHaveLength(1)
  expect(frames[0].close).toHaveBeenCalledOnce()
  expect(closeVideo).toHaveBeenCalledOnce()
  expect(opts.onProgress).not.toHaveBeenCalledWith(1)
})

function audioNode() {
  return {
    gain: { setValueCurveAtTime: vi.fn(), setValueAtTime() {} },
    frequency: {},
    Q: {},
    pan: {},
    playbackRate: {},
    connect: (next: unknown) => next,
    start: vi.fn(),
    stop: vi.fn(),
  }
}

class OfflineMix {
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {}
  createBufferSource = audioNode
  createGain = audioNode
  createStereoPanner = audioNode
  createBiquadFilter = audioNode
  async decodeAudioData() {
    return { duration: 10 }
  }
  async startRendering() {
    return {
      ...this,
      getChannelData: (ch: number) => new Float32Array(this.length).fill(ch ? -0.25 : 0.5),
    }
  }
}

function withAudio() {
  const project = blankProject()
  project.assets.push({
    id: 'a',
    name: 'sound',
    kind: 'audio',
    src: 'blob:a',
    duration: 10,
    file: new File(['sound'], 'a.wav'),
  })
  project.clips.push(makeClip('music', 0, 10, { asset: 'a' }))
  return project
}

it.each(['mp4', 'webm'] as const)('muxes synthetic stereo and video chunks into %s', async (format) => {
  const { samples, closeAudio, closeVideo } = codecs()
  vi.stubGlobal('OfflineAudioContext', OfflineMix)
  const opts = options(format)
  opts.range.end = 2.051
  opts.project = withAudio()
  const file = await exportWebCodecs(opts)
  expect(file.type).toBe('video/' + format)
  const bytes = new Uint8Array(await file.arrayBuffer())
  expect(bytes.length).toBeGreaterThan(100)
  const text = new TextDecoder().decode(bytes)
  if (format === 'mp4') {
    expect(text.slice(4, 8)).toBe('ftyp')
    expect(text).toContain('avcC')
    expect(text).toContain('mp4a')
  } else {
    expect([...bytes.slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
    expect(text).toContain('V_VP9')
    expect(text).toContain('A_OPUS')
    const position = String.fromCharCode(...bytes.slice(0, 1024)).indexOf('\x44\x89\x88')
    expect(new DataView(bytes.buffer).getFloat64(position + 3)).toBeCloseTo(51)
  }
  let offset = 0
  for (const { init, close } of samples) {
    expect(init).toMatchObject({
      numberOfChannels: 2,
      sampleRate: 48000,
      timestamp: Math.round((offset * 1e6) / 48000),
    })
    const planes = init.data as Float32Array
    expect(planes[0]).toBe(0.5)
    expect(planes[init.numberOfFrames]).toBe(-0.25)
    offset += init.numberOfFrames
    expect(close).toHaveBeenCalledOnce()
  }
  expect(offset).toBe(2448)
  expect(closeAudio).toHaveBeenCalledOnce()
  expect(closeVideo).toHaveBeenCalledOnce()
})

it.each(['mp4', 'webm'] as const)(
  'rebases shifted video independently from audio priming in %s',
  async (format) => {
    const { samples, frames } = codecs(33333)
    vi.stubGlobal('OfflineAudioContext', OfflineMix)
    const opts = { ...options(format), range: { start: 3.5, end: 3.6 }, project: withAudio() }
    const file = await exportWebCodecs(opts)
    expect(frames).toHaveLength(3)
    expect(samples.length).toBeGreaterThan(0)
    expect(file.type).toBe('video/' + format)
    expect(opts.onProgress).toHaveBeenLastCalledWith(1)
  },
)

it('repairs duplicate Firefox avcC headers and preserves valid Chromium parameter sets', async () => {
  // The same 720p test pattern encoded on Windows. The keyframe has exactly one NAL header per set.
  const firefox =
    '0164001f0301001b676764001fac2cac05005ba10000030001000003003c0da08845380100056868ce3c30'
  const repaired = '0164001fffe1001a6764001fac2cac05005ba10000030001000003003c0da088453801000468ce3c30'
  const chrome = '01640029ffe1001667640029ac2b402802dd0800001f400007530078e15501000468ee3cb0fdf8f800'
  const parse = (hex: string) => Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16))
  for (const [input, expected] of [
    [firefox, repaired],
    [chrome, chrome],
    [repaired, repaired],
  ]) {
    const description = parse('00' + input + '00').subarray(1, -1)
    codecs(0, description)
    const file = await exportWebCodecs({ ...options(), range: { start: 0, end: 1 / 30 } })
    const bytes = new Uint8Array(await file.arrayBuffer())
    const avcC = String.fromCharCode(...bytes).indexOf('avcC')
    const size = new DataView(bytes.buffer).getUint32(avcC - 4)
    expect(bytes.slice(avcC + 4, avcC - 4 + size)).toEqual(parse(expected))
    expect(description).toEqual(parse(input))
  }
})

it('writes Firefox H.264 B-frames with increasing decode times and signed display offsets', async () => {
  const { Video } = codecs()
  const timestamps = [33333, 100000, 66667, 133333]
  vi.spyOn(Video.prototype, 'encode').mockImplementation(function (
    this: InstanceType<typeof Video>,
    frame,
    opts,
  ) {
    const chunk = new Chunk(timestamps.shift()!, frame.init.duration!, opts?.keyFrame ? 'key' : 'delta')
    const decoderConfig = { codec: this.config.codec, description: new Uint8Array([1, 100, 0, 40]) }
    this.callbacks.output(chunk, opts?.keyFrame ? { decoderConfig } : undefined)
  })
  const file = await exportWebCodecs({ ...options(), range: { start: 0, end: 4 / 30 } })
  const raw = await file.arrayBuffer()
  const data = new DataView(raw)
  const text = String.fromCharCode(...new Uint8Array(raw))
  const ctts = text.indexOf('ctts')
  expect(ctts).toBeGreaterThan(0)
  expect(data.getUint8(ctts + 4)).toBe(1)
  expect(data.getUint32(ctts + 8)).toBe(4)
  expect([0, 1, 2, 3].map((i) => data.getInt32(ctts + 16 + i * 8))).toEqual([0, 1, -1, 0])
  const stts = text.indexOf('stts')
  expect(data.getUint32(stts + 8)).toBe(1)
  expect(data.getUint32(stts + 12)).toBe(4)
  expect(data.getUint32(stts + 16)).toBe(1)
})

it('skips the soundtrack when the audio encoder is unsupported or the range is silent', async () => {
  const { Audio, closeAudio } = codecs()
  Audio.isConfigSupported.mockRejectedValue(new Error('Unsupported'))
  const opts = { ...options(), project: withAudio() }
  const file = await exportWebCodecs(opts)
  expect(await file.text()).not.toContain('mp4a')
  expect(closeAudio).not.toHaveBeenCalled()
  const { samples } = codecs()
  opts.project.tracks[2].muted = true
  await exportWebCodecs(opts)
  expect(samples).toHaveLength(0)
})

it('closes audio and video even when cancelled while the encoder is flushing', async () => {
  const { Audio, closeAudio, closeVideo, frames, samples } = codecs()
  const cancel = new AbortController()
  vi.stubGlobal('OfflineAudioContext', OfflineMix)
  vi.spyOn(Audio.prototype, 'flush').mockImplementation(() => {
    queueMicrotask(() => cancel.abort(new Error('stop')))
    return new Promise(() => {})
  })
  const opts = {
    ...options(),
    range: { start: 1, end: 1.01 },
    signal: cancel.signal,
    project: withAudio(),
  }
  await expect(exportWebCodecs(opts)).rejects.toThrow('stop')
  expect(closeAudio).toHaveBeenCalledOnce()
  expect(closeVideo).toHaveBeenCalledOnce()
  expect(samples[0].close).toHaveBeenCalledOnce()
  expect(frames[0].close).toHaveBeenCalledOnce()
})

it('schedules the audible parts of overlapping video and audio clips using local gain and EQ', async () => {
  const sources = vi.fn(audioNode)
  const gains = vi.fn(audioNode)
  const filters = vi.fn(audioNode)
  const pans = vi.fn(audioNode)
  class Graph extends OfflineMix {
    createBufferSource = sources
    createGain = gains
    createBiquadFilter = filters
    createStereoPanner = pans
  }
  const decode = vi.spyOn(OfflineMix.prototype, 'decodeAudioData')
  vi.stubGlobal('OfflineAudioContext', Graph)
  const project = withAudio()
  project.tracks.push(
    { id: 'muted', kind: 'audio', muted: true },
    { id: 'hidden', kind: 'visual', hidden: true },
  )
  project.assets.push({ ...project.assets[0], id: 'v', kind: 'video' })
  const clip = makeClip('main', 1, 4, {
    asset: 'v',
    offset: 0.5,
    rate: 2,
    volume: 0,
    fadeIn: 2,
    fadeOut: 1,
    sound: { highpass: true, low: -2, mid: 3, high: 4, pan: -50 },
  })
  clip.keyframes = [{ ...pose(clip, 0), volume: 100 }, pose(clip, 4)]
  project.clips = [
    clip,
    makeClip('music', 2.5, 1, { asset: 'a', offset: 3, rate: 0.5, volume: 35 }),
    makeClip('music', 4, 2, { asset: 'a' }),
    makeClip('music', 1, 1, { asset: 'a' }),
    makeClip('music', 4.5, 1, { asset: 'a' }),
    makeClip('music', 2, 1, { asset: 'a', volume: 0 }),
    makeClip('muted', 2, 1, { asset: 'a' }),
    makeClip('hidden', 2, 1, { asset: 'v' }),
  ]
  const mix = await mixProjectAudio(project, { start: 2, end: 4.5 }, 24000)
  expect(mix).toMatchObject({ length: 60000, numberOfChannels: 2, sampleRate: 24000 })
  expect(decode).toHaveBeenCalledTimes(2)
  expect(sources).toHaveBeenCalledTimes(3)
  const [video, music, tail] = sources.mock.results.map((result) => result.value)
  expect(video.playbackRate.value).toBe(2)
  expect(video.start).toHaveBeenCalledWith(0, 2.5)
  expect(video.stop).toHaveBeenCalledWith(2.5)
  expect(music.start).toHaveBeenCalledWith(0.5, 3)
  expect(music.stop).toHaveBeenCalledWith(1.5)
  expect(music.playbackRate.value).toBe(0.5)
  expect(tail.start).toHaveBeenCalledWith(2, 0)
  expect(tail.stop).toHaveBeenCalledWith(2.5)
  const [curve, when, span] = gains.mock.results[0].value.gain.setValueCurveAtTime.mock.calls[0]
  expect([when, span]).toEqual([0, 2.5])
  expect(curve[0]).toBeCloseTo(0.375)
  expect(curve.at(-1)).toBeCloseTo(0.0625)
  expect(gains.mock.results[1].value.gain.value).toBeCloseTo(0.35)
  expect(filters.mock.results.slice(0, 4).map((r) => r.value)).toMatchObject([
    { type: 'highpass', frequency: { value: 95 } },
    { type: 'lowshelf', frequency: { value: 180 }, gain: { value: -2 } },
    { type: 'peaking', frequency: { value: 1600 }, Q: { value: 0.75 }, gain: { value: 3 } },
    { type: 'highshelf', frequency: { value: 6000 }, gain: { value: 4 } },
  ])
  expect(pans.mock.results[0].value.pan.value).toBe(-0.5)
  expect(pans.mock.results[1].value.pan.value).toBe(0)
})

it('keeps mono clip WAVs mono unless panned, and applies the same filters as the mix', async () => {
  const filters = vi.fn(audioNode)
  const pans = vi.fn(audioNode)
  class Graph extends OfflineMix {
    createBiquadFilter = filters
    createStereoPanner = pans
  }
  vi.stubGlobal('OfflineAudioContext', Graph)
  const input = { numberOfChannels: 1 } as AudioBuffer
  const clip = makeClip('music', 0, 1, {
    sound: { highpass: true, low: -2, mid: 3, high: 4, pan: 100 },
  })
  expect((await renderSound(input, clip)).numberOfChannels).toBe(2)
  expect(pans.mock.results[0].value.pan.value).toBe(1)
  expect(filters.mock.results.map((r) => r.value)).toMatchObject([
    { type: 'highpass', frequency: { value: 95 } },
    { type: 'lowshelf', gain: { value: -2 } },
    { type: 'peaking', gain: { value: 3 } },
    { type: 'highshelf', gain: { value: 4 } },
  ])
  const centered = { ...clip, sound: { ...clip.sound!, pan: 0 } }
  expect((await renderSound(input, centered)).numberOfChannels).toBe(1)
  expect(pans).toHaveBeenCalledOnce()
})

it('exports stereo WAV for the whole timeline or an exact range without starting the player', async () => {
  vi.stubGlobal('OfflineAudioContext', OfflineMix)
  const project = withAudio()
  project.clips[0].length = 0.2
  update({ project, time: 0.1 })
  const progress = vi.fn()
  for (const range of [undefined, { start: 0.04, end: 0.09 }]) {
    const file = await renderFile('wav', 720, new AbortController().signal, progress, range)
    const bytes = new DataView(await file.arrayBuffer())
    const size = (range ? 2400 : 9600) * 4
    expect(file.type).toBe('audio/wav')
    expect(file.size).toBe(size + 44)
    expect(await file.slice(0, 4).text()).toBe('RIFF')
    expect(bytes.getUint16(22, true)).toBe(2)
    expect(bytes.getUint32(24, true)).toBe(48000)
    expect(bytes.getUint32(40, true)).toBe(size)
    expect(bytes.getInt16(44, true)).toBe(16384)
    expect(bytes.getInt16(46, true)).toBe(-8192)
    expect(progress).toHaveBeenLastCalledWith(1)
    expect(current()).toMatchObject({ time: 0.1, playing: false, exporting: false })
  }
})

it('allows silent video but propagates decoding failures on explicit audio tracks', async () => {
  const { samples } = codecs()
  vi.stubGlobal('OfflineAudioContext', OfflineMix)
  vi.spyOn(OfflineMix.prototype, 'decodeAudioData').mockRejectedValue(new Error('no audio'))
  vi.spyOn(OfflineMix.prototype, 'startRendering').mockImplementation(async function (this: OfflineMix) {
    return Object.assign(this, { getChannelData: () => new Float32Array(this.length) })
  })
  const project = withAudio()
  const opts = { ...options('webm'), project }
  await expect(mixProjectAudio(project, opts.range)).rejects.toThrow()
  project.assets[0].kind = 'video'
  project.clips[0].track = 'main'
  const file = await exportWebCodecs(opts)
  expect(await file.text()).not.toContain('A_OPUS')
  expect(samples).toHaveLength(0)
})

it('cancels WAV export during a pending decode and releases the editor', async () => {
  const ctrl = new AbortController()
  vi.stubGlobal('OfflineAudioContext', OfflineMix)
  vi.spyOn(OfflineMix.prototype, 'decodeAudioData').mockImplementation(() => {
    queueMicrotask(() => ctrl.abort(new Error('cancel audio')))
    return new Promise(() => {})
  })
  const render = vi.spyOn(OfflineMix.prototype, 'startRendering')
  update({ project: withAudio(), time: 4 })
  await expect(renderFile('wav', 720, ctrl.signal, vi.fn())).rejects.toThrow('cancel audio')
  expect(render).not.toHaveBeenCalled()
  expect(current()).toMatchObject({ exporting: false, time: 4 })
})

function mountPlayer() {
  const videos: Video[] = []
  class Video extends EventTarget {
    src = ''
    readyState = 2
    paused = true
    seeking = false
    pending?: ReturnType<typeof setTimeout>
    position = 0
    videoWidth = 640
    videoHeight = 360
    constructor() {
      super()
      videos.push(this)
    }
    get currentTime() {
      return this.position
    }
    set currentTime(time: number) {
      // A new media seek supersedes the previous pending seek.
      clearTimeout(this.pending)
      this.seeking = true
      this.pending = setTimeout(() => {
        this.position = time
        this.seeking = false
        this.dispatchEvent(new Event('seeked'))
      }, 0)
    }
    removeAttribute() {
      clearTimeout(this.pending)
      this.src = ''
    }
    pause() {}
    load() {}
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: (): object => ({
      canvas,
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      drawImage() {},
      fillRect() {},
    }),
  }
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('HTMLMediaElement', Video)
  vi.stubGlobal('HTMLVideoElement', Video)
  vi.stubGlobal('HTMLImageElement', class {})
  vi.stubGlobal('document', {
    hidden: true,
    fonts: Object.assign(new EventTarget(), { ready: Promise.resolve() }),
    createElement: () => new Video(),
  })
  const project = blankProject()
  project.tracks[1].muted = true
  project.assets.push({ id: 'v', kind: 'video', name: 'clip', src: 'blob:v', duration: 10 })
  project.clips.push(
    makeClip('main', 0, 1, { asset: 'v', offset: 3 }),
    makeClip('main', 1, 2, {
      asset: 'v',
      offset: 5,
      rate: 2,
      transition: { type: 'flash', duration: 1 },
    }),
  )
  update({ project, time: 1.1 })
  const detach = attach(canvas as unknown as HTMLCanvasElement)
  return { canvas, videos, detach }
}

it('waits for both sides of a transition and restores the original playhead and resolution', async () => {
  const { frames } = codecs()
  const { videos, canvas, detach } = mountPlayer()
  const signal = new AbortController().signal
  const range = { start: 1.2, end: 1.3 }
  try {
    await renderFile(
      'mp4',
      1080,
      signal,
      (progress) => {
        if (!progress || progress === 1) return
        const [incoming, outgoing] = videos
        expect(incoming.seeking || outgoing.seeking).toBe(false)
        expect(incoming.currentTime).toBeCloseTo(5.401 + ((frames.length - 1) * 2) / 30, 6)
        expect(outgoing.currentTime).toBeCloseTo(4 - 1 / 30 + 0.001, 6)
        expect(canvas.height).toBe(1080)
      },
      range,
    )
    expect(frames).toHaveLength(3)
    expect(current()).toMatchObject({ time: 1.1, exporting: false, playing: false })
    await vi.waitFor(() => expect(canvas.height).toBe(720))
  } finally {
    detach()
  }
})

it('samples each 30 fps source frame once when the decoder truncates seeks to milliseconds', async () => {
  const { frames } = codecs()
  const { videos, canvas, detach } = mountPlayer()
  const selected: number[] = []
  try {
    await renderFile(
      'mp4',
      2160,
      new AbortController().signal,
      (progress) => {
        if (!progress || progress === 1) return
        const source = videos.find((video) => video.src && video.position >= 3 && video.position < 4)!
        const ms = Math.floor((source.position - 3) * 1000)
        selected.push(Math.floor((ms * 30) / 1000))
        expect(canvas).toMatchObject({ width: 3840, height: 2160 })
      },
      { start: 0, end: 1 },
    )
    expect(frames).toHaveLength(30)
    expect(selected).toEqual(Array.from({ length: 30 }, (_, i) => i))
  } finally {
    detach()
  }
})

it('automatically retries early encoder failures in real time but never restarts after output', async () => {
  const { Video } = codecs()
  const { detach } = mountPlayer()
  const fallback = vi.spyOn(recorder, 'exportVideo').mockResolvedValue(new Blob(['recorded']))
  vi.spyOn(recorder, 'availableFormats').mockReturnValue(['mp4'])
  vi.stubGlobal(
    'AudioContext',
    class {
      createGain = audioNode
      createMediaStreamDestination = audioNode
      async resume() {}
    },
  )
  const mode = vi.fn()
  const run = () =>
    renderFile(
      'mp4',
      480,
      new AbortController().signal,
      vi.fn(),
      { start: 1.2, end: 1.3 },
      30,
      1,
      'auto',
      mode,
    )
  try {
    vi.spyOn(Video.prototype, 'configure').mockImplementationOnce(() => {
      throw new Error('start')
    })
    expect(await (await run()).text()).toBe('recorded')
    expect(mode.mock.calls.flat()).toEqual(['offline', 'realtime'])
    vi.spyOn(Video.prototype, 'flush').mockRejectedValueOnce(new Error('late failure'))
    await expect(run()).rejects.toThrow('late failure')
    expect(fallback).toHaveBeenCalledOnce()
    expect(current()).toMatchObject({ time: 1.1, exporting: false })
  } finally {
    detach()
  }
})
