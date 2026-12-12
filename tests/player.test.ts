import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { current, seek, update } from '../src/editor'
import { exportVideo } from '../src/export'
import { encodeGif } from '../src/gif'
import { blankProject, makeClip, music, type Clip } from '../src/model'
import { attach, grabStill, playPause, renderFile } from '../src/player'

vi.mock('../src/export', () => ({ exportVideo: vi.fn() }))
vi.mock('../src/gif', () => ({ encodeGif: vi.fn() }))

const elements: Media[] = []
const loaded = () => elements.filter((el) => el.src)
class Media extends EventTarget {
  readyState = 2
  seeking = false
  currentTime = 0
  paused = true
  src = ''
  load = vi.fn()
  constructor() {
    super()
    elements.push(this)
  }
  async play() {
    this.paused = false
  }
  pause() {
    this.paused = true
  }
  removeAttribute() {
    this.src = ''
  }
}
class Video extends Media {
  videoWidth = 640
  videoHeight = 360
}

const paint = vi.fn()
const clear = vi.fn()
const font = vi.fn()
function canvas() {
  const el = {
    width: 0,
    height: 0,
    getContext: (): object => ({
      canvas: el,
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      getTransform: () => ({ e: 0, f: 0 }),
      measureText: () => ({ width: 50 }),
      fillText() {},
      set font(value: string) {
        font(value)
      },
      drawImage: paint,
      fillRect: clear,
    }),
    toBlob: (cb: BlobCallback) => cb(new Blob(['frame'])),
  }
  return el as unknown as HTMLCanvasElement
}

const disconnect = vi.fn()
const ramp = vi.fn()
function node() {
  return {
    gain: { setTargetAtTime: ramp, setValueAtTime() {}, cancelScheduledValues() {} },
    frequency: {},
    Q: {},
    pan: {},
    connect: (next: unknown) => next,
    disconnect,
  }
}
const inputs = vi.fn(node)
class Sound {
  currentTime = 0
  createMediaElementSource = inputs
  createGain = node
  createMediaStreamDestination = node
  createBiquadFilter = node
  createStereoPanner = node
  async resume() {}
}

function project(clips: Clip[]) {
  const p = blankProject()
  p.assets.push(
    { id: 'v', name: 'video', kind: 'video', src: 'blob:v', duration: 100 },
    { id: 'a', name: 'sound', kind: 'audio', src: 'blob:a', duration: 100 },
  )
  p.clips = clips
  return p
}
const video = (start: number, length = 1, extra: Partial<Clip> = {}) =>
  makeClip('main', start, length, { asset: 'v', offset: start, ...extra })
let detach: () => void
beforeEach(() => {
  vi.stubGlobal('HTMLMediaElement', Media)
  vi.stubGlobal('HTMLVideoElement', Video)
  vi.stubGlobal('HTMLCanvasElement', class {})
  vi.stubGlobal('HTMLImageElement', class {})
  vi.stubGlobal('AudioContext', Sound)
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', {
    fonts: Object.assign(new EventTarget(), { ready: Promise.resolve() }),
    createElement: (tag: string) =>
      tag === 'video' ? new Video() : tag === 'audio' ? new Media() : canvas(),
  })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  update({ project: blankProject(), playing: false, time: 0 })
  detach = attach(canvas())
})
afterEach(() => {
  detach()
  expect(loaded()).toHaveLength(0)
  elements.length = 0
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('bounds dense split tracks, releases distant clips and invalidates replaced URLs', () => {
  const clips = Array.from({ length: 25 }, (_, i) => video(i / 10, 0.1))
  const p = project([...clips.reverse(), video(9)])
  update({ project: p })
  expect(loaded().map((el) => el.currentTime)).toEqual([0, 0.1, 0.2, 0.3])
  const previous = loaded()
  seek(2.25)
  expect(loaded().map((el) => el.currentTime)).toEqual([2.25, 2.3, 2.4])
  expect(previous.every((el) => el.paused && !el.src && el.load.mock.calls.length === 1)).toBe(true)
  update({ project: { ...p, assets: [{ ...p.assets[0], src: 'blob:new' }] } })
  expect(loaded().map((el) => el.src)).toEqual(['blob:new', 'blob:new', 'blob:new'])
  seek(0.02)
  expect(loaded()).toHaveLength(4)
})

it('makes built-in audio seekable on static hosts and releases the temporary URL', async () => {
  const fetch = vi.fn(async () => new Response(new Blob(['audio'])))
  vi.stubGlobal('fetch', fetch)
  const p = blankProject()
  p.assets = [music[0]]
  p.clips = [makeClip('music', 0, 2, { asset: music[0].id, offset: 7 }), video(10)]
  update({ project: p })
  await vi.waitFor(() => expect(loaded()).toHaveLength(1))
  const [audio] = loaded()
  audio.dispatchEvent(new Event('loadeddata'))
  expect(audio.currentTime).toBe(7)
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const url = audio.src
  expect(url).toMatch(/^blob:/)
  seek(10)
  expect(revoke).toHaveBeenCalledWith(url)
  revoke.mockRestore()
  expect(fetch).toHaveBeenCalledOnce()
})

it('plays overlapping takes independently and disconnects the entire audio chain', async () => {
  const p = project([
    video(0, 3),
    video(0, 3, { track: 'overlay', offset: 5, rate: 2 }),
    makeClip('music', 0, 3, { asset: 'a' }),
    video(3),
    video(10),
  ])
  p.tracks.push({ id: 'overlay', kind: 'visual', muted: true })
  update({ project: p, time: 1 })
  expect(loaded().map((el) => el.currentTime)).toEqual([7, 1, 1, 3])
  await playPause()
  expect(loaded().filter((el) => !el.paused)).toHaveLength(3)
  expect(inputs).toHaveBeenCalledTimes(3)
  expect(ramp).toHaveBeenCalledWith(1, 0, 0.003)
  expect(ramp).toHaveBeenCalledWith(0, expect.any(Number), 0.002)
  ramp.mockClear()
  update({ muted: true })
  expect(ramp).toHaveBeenCalledWith(0, 0, 0.003)
  update({ muted: false })
  expect(ramp).toHaveBeenCalledWith(1, 0, 0.003)
  seek(10)
  expect(loaded()).toHaveLength(1)
  expect(disconnect).toHaveBeenCalledTimes(3 * 7)
})

it('keeps the previous complete frame until both sides of a transition have settled', async () => {
  const p = project([
    video(0, 10, { offset: 4, rate: 2 }),
    video(10, 2, { transition: { type: 'flash', duration: 1 } }),
    video(12),
  ])
  update({ project: p, time: 9 })
  const [previous, incoming, future] = loaded()
  previous.seeking = true
  incoming.readyState = future.readyState = 0
  clear.mockClear()
  seek(10.2)
  const still = grabStill()
  expect(previous.currentTime).toBeCloseTo(24 - 1 / 30)
  expect(previous.paused).toBe(true)
  incoming.readyState = 2
  incoming.dispatchEvent(new Event('loadeddata'))
  expect(clear).not.toHaveBeenCalled()
  previous.seeking = false
  previous.dispatchEvent(new Event('seeked'))
  expect(await still).toBeInstanceOf(Blob)
  expect(paint.mock.lastCall?.[0]).toBe(previous)
  seek(11)
  expect(previous.src).toBe('')
})

it('retargets paused seeks and cancels a stale snapshot when its source is reclaimed', async () => {
  update({ project: project([video(0, 8), video(10)]) })
  const [source] = loaded()
  source.seeking = true
  seek(1)
  seek(2)
  expect(source.currentTime).toBe(2)
  const frame = grabStill()
  seek(10)
  await expect(frame).rejects.toThrow()
  clear.mockClear()
  source.dispatchEvent(new Event('seeked'))
  expect(clear).not.toHaveBeenCalled()
})

it('loads a hidden clip on demand for a raw still, then frees the temporary decoder', async () => {
  const clip = video(1, 3, { offset: 8, rate: 1.5 })
  const p = project([clip])
  p.tracks[1].hidden = true
  update({ project: p, time: 2 })
  expect(loaded()).toHaveLength(0)
  const frame = grabStill(clip)
  // A browser can reset a seek made before the metadata was available.
  elements[0].currentTime = 0
  elements[0].dispatchEvent(new Event('loadedmetadata'))
  expect(await frame).toBeInstanceOf(Blob)
  expect(elements[0].currentTime).toBe(9.5)
  expect(loaded()).toHaveLength(0)
  seek(0)
  await expect(grabStill(clip)).rejects.toThrow()
})

it('uses the project font and the same CJK fallbacks for preview and export', async () => {
  update({
    project: project([
      makeClip('titles', 0, 1, { font: 'FloeCut-local', text: '你好', caption: '世界' }),
    ]),
  })
  const fallback = '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  expect(font).toHaveBeenCalledWith('700 72px "FloeCut-local", ' + fallback)
  expect(font.mock.lastCall?.[0]).toContain('Manrope, ' + fallback)
  vi.mocked(exportVideo).mockResolvedValueOnce(new Blob())
  await renderFile('mp4', 1080, new AbortController().signal, vi.fn())
  expect(font).toHaveBeenCalledWith('700 108px "FloeCut-local", ' + fallback)
})

it('warms only the export range, including an outgoing clip, and restores the preview', async () => {
  update({
    project: project([
      video(0),
      video(5, 5),
      video(10, 2, { transition: { type: 'flash', duration: 1 } }),
      video(12),
      video(13),
    ]),
  })
  vi.mocked(exportVideo).mockImplementationOnce(async (options) => {
    expect(loaded()).toHaveLength(3)
    expect(loaded().map((el) => el.currentTime)).toEqual([10.2, 10 - 1 / 30, 12])
    expect(options.canvas.height).toBe(1080)
    return new Blob()
  })
  await renderFile('webm', 1080, new AbortController().signal, vi.fn(), { start: 10.2, end: 13 })
  expect(exportVideo).toHaveBeenCalledOnce()
  expect(loaded().map((el) => el.currentTime)).toEqual([0])
  expect(current().exporting).toBe(false)
})

it('advances the GIF source window on demand and omits audio', async () => {
  update({ project: project([video(0), video(8), makeClip('music', 0, 9, { asset: 'a' })]) })
  vi.mocked(encodeGif).mockImplementationOnce(async (_, __, ___, ____, render) => {
    expect(loaded()).toHaveLength(1)
    await render(8.5)
    expect(loaded().map((el) => el.currentTime)).toEqual([8.501])
    return new Blob()
  })
  await renderFile('gif', 360, new AbortController().signal, vi.fn())
  expect(encodeGif).toHaveBeenCalledOnce()
  expect(loaded()).toHaveLength(2)
})

it('aborts preload cleanly and propagates decoding failures', async () => {
  update({ project: project([video(0)]) })
  const [source] = loaded()
  source.readyState = 0
  const ctrl = new AbortController()
  const aborted = renderFile('gif', 360, ctrl.signal, vi.fn())
  ctrl.abort(new Error('cancelled'))
  await expect(aborted).rejects.toThrow('cancelled')
  const failed = renderFile('gif', 360, new AbortController().signal, vi.fn())
  source.dispatchEvent(new Event('error'))
  await expect(failed).rejects.toThrow('video')
  expect(encodeGif).not.toHaveBeenCalled()
  expect(current().exporting).toBe(false)
})
