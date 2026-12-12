import { decodeSound, gainAt, wavFile } from './audio'
import { avcLevel, videoBitrate, type Format } from './export'
import { t } from './i18n'
import { end, type Clip, type Project } from './model'

type Range = { start: number; end: number }
type Config = { video: VideoEncoderConfig; audio?: AudioEncoderConfig }
export type OfflineFormats = Partial<Record<Format, Config>>
const stereo = { numberOfChannels: 2, sampleRate: 48000 }

// VP9 levels use pixels per picture, luma samples per second and average bitrate.
function vp9Level(pixels: number, fps: number, bitrate: number) {
  const rate = pixels * fps
  if (pixels <= 983040 && rate <= 36864000 && bitrate <= 12_000_000) return 31
  if (pixels <= 2228224 && rate <= 83558400 && bitrate <= 18_000_000) return 40
  if (pixels <= 2228224 && rate <= 160432128 && bitrate <= 30_000_000) return 41
  if (pixels <= 8912896 && rate <= 311951360 && bitrate <= 60_000_000) return 50
  if (pixels <= 8912896 && rate <= 588251136) return 51
  return 60
}

export function videoFormats(offline: OfflineFormats, recorder: Format[], needsAudio: boolean) {
  const formats = (['mp4', 'webm'] as const).filter((f) => offline[f] || recorder.includes(f))
  const withSound = (f: Format) => !!offline[f]?.audio || recorder.includes(f)
  // Prefer offline encoding with sound, then real-time recording. Keep any explicit user choice.
  const preferred = needsAudio
    ? (formats.find((f) => offline[f]?.audio) ?? formats.find(withSound) ?? formats[0])
    : formats[0]
  return { formats, preferred, silent: formats.filter((f) => needsAudio && !withSound(f)) }
}

const probes = new Map<string, Promise<OfflineFormats>>()
let encoders: unknown[] = []

export function probeOfflineFormats(
  width = 1280,
  height = 720,
  fps = 30,
  quality = 1,
): Promise<OfflineFormats> {
  const globals = [
    globalThis.VideoEncoder,
    globalThis.VideoEncoder?.isConfigSupported,
    globalThis.VideoFrame,
    globalThis.AudioEncoder,
    globalThis.AudioEncoder?.isConfigSupported,
    globalThis.AudioData,
  ]
  if (globals.some((value, i) => value !== encoders[i])) {
    encoders = globals
    probes.clear()
  }
  if (
    typeof VideoFrame !== 'function' ||
    typeof VideoEncoder !== 'function' ||
    typeof VideoEncoder.isConfigSupported !== 'function'
  )
    return Promise.resolve({})

  const key = [width, height, fps, quality].join('/')
  const cached = probes.get(key)
  if (cached) return cached
  const bitrate = videoBitrate(width, height, fps, quality)
  const level = avcLevel(width, height, fps, bitrate)
  const codecs = {
    mp4: ['6400', '4d00', '4200'].map((profile) => 'avc1.' + profile + level),
    webm: [`vp09.00.${vp9Level(width * height, fps, bitrate)}.08`, 'vp8'],
  }
  async function probe(format: Format): Promise<Config | undefined> {
    for (const codec of codecs[format]) {
      const video: VideoEncoderConfig = {
        codec,
        width,
        height,
        framerate: fps,
        bitrate,
        ...(format === 'mp4' && { avc: { format: 'avc' } }),
      }
      try {
        if (!(await VideoEncoder.isConfigSupported(video)).supported) continue
      } catch {
        continue
      }
      const audio = { ...stereo, codec: format === 'mp4' ? 'mp4a.40.2' : 'opus', bitrate: 192_000 }
      if (
        typeof AudioData === 'function' &&
        typeof AudioEncoder === 'function' &&
        typeof AudioEncoder.isConfigSupported === 'function'
      ) {
        try {
          if ((await AudioEncoder.isConfigSupported(audio)).supported) return { video, audio }
        } catch {
          // A browser may support only the video part of a container.
        }
      }
      return { video }
    }
  }
  const pending = Promise.all([probe('mp4'), probe('webm')]).then(([mp4, webm]) => ({
    ...(mp4 && { mp4 }),
    ...(webm && { webm }),
  }))
  probes.set(key, pending)
  return pending
}

// Web Audio decoding and encoder.flush() have no AbortSignal parameter.
export function interruptible<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export const neutralSound = { low: 0, mid: 0, high: 0, pan: 0, highpass: false }

// The preview and the offline mixer must apply the same filters in the same order.
export function soundStrip(ctx: BaseAudioContext, input: AudioNode) {
  const cut = ctx.createBiquadFilter()
  cut.type = 'highpass'
  const low = ctx.createBiquadFilter()
  low.type = 'lowshelf'
  low.frequency.value = 180
  const mid = ctx.createBiquadFilter()
  mid.type = 'peaking'
  mid.frequency.value = 1600
  mid.Q.value = 0.75
  const high = ctx.createBiquadFilter()
  high.type = 'highshelf'
  high.frequency.value = 6000
  const pan = ctx.createStereoPanner()
  const output = ctx.createGain()
  output.gain.value = 0
  input.connect(cut).connect(low).connect(mid).connect(high).connect(pan).connect(output)
  return {
    output,
    setSound(s = neutralSound) {
      cut.frequency.value = s.highpass ? 95 : 0
      low.gain.value = s.low
      mid.gain.value = s.mid
      high.gain.value = s.high
      pan.pan.value = s.pan / 100
    },
    disconnect() {
      for (const node of [input, cut, low, mid, high, pan, output]) node.disconnect()
    },
  }
}

function* audioClips(project: Project, range: Range) {
  const tracks = new Set(
    project.tracks
      .filter((lane) => lane.kind !== 'text' && !lane.hidden && !lane.muted)
      .map((lane) => lane.id),
  )
  for (const clip of project.clips) {
    if (!tracks.has(clip.track) || !clip.asset || clip.start >= range.end || end(clip) <= range.start)
      continue
    if (clip.keyframes?.length ? !clip.keyframes.some((k) => k.volume > 0) : !clip.volume) continue
    const asset = project.assets.find((a) => a.id === clip.asset)
    if (asset && asset.kind !== 'image') yield { clip, asset }
  }
}

export function hasProjectAudio(project: Project, range: Range) {
  return !audioClips(project, range).next().done
}

function scheduleGain(gain: AudioParam, clip: Clip, when: number, local: number, span: number) {
  if (!clip.keyframes?.length && !clip.fadeIn && !clip.fadeOut) {
    gain.value = gainAt(clip, local)
    return
  }
  const steps = Math.max(1, Math.ceil(span * 120))
  const curve = Float32Array.from({ length: steps + 1 }, (_, i) =>
    gainAt(clip, local + (span * i) / steps),
  )
  gain.setValueCurveAtTime(curve, when, span)
}

export async function mixProjectAudio(
  project: Project,
  range: Range,
  sampleRate = stereo.sampleRate,
  signal = new AbortController().signal,
): Promise<AudioBuffer> {
  signal.throwIfAborted()
  const samples = Math.round((range.end - range.start) * sampleRate)
  if (!(samples > 0)) throw new Error(t('时间线上还没有片段', 'The timeline is empty.'))
  if (typeof OfflineAudioContext !== 'function')
    throw new Error(t('当前浏览器不支持离线混音', 'This browser does not support offline audio mixing.'))
  const context = new OfflineAudioContext(2, samples, sampleRate)
  const decoded = new Map<string, AudioBuffer | null>()
  for (const { clip, asset } of audioClips(project, range)) {
    if (!decoded.has(asset.id)) {
      try {
        decoded.set(asset.id, await interruptible(decodeSound(asset), signal))
      } catch (error) {
        signal.throwIfAborted()
        if (asset.kind !== 'video') throw error
        // Videos can have no audio stream at all.
        decoded.set(asset.id, null)
      }
    }
    const buffer = decoded.get(asset.id)
    if (!buffer) continue
    const start = Math.max(clip.start, range.start)
    const stop = Math.min(end(clip), range.end)
    const local = start - clip.start
    const when = start - range.start
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = clip.rate
    const strip = soundStrip(context, source)
    strip.setSound(clip.sound)
    scheduleGain(strip.output.gain, clip, when, local, stop - start)
    strip.output.connect(context.destination)
    source.start(when, clip.offset + local * clip.rate)
    source.stop(stop - range.start)
  }
  signal.throwIfAborted()
  return interruptible(context.startRendering(), signal)
}

export function mixedWav(buffer: AudioBuffer, name = 'FloeCut'): Blob {
  return wavFile(buffer, name)
}

async function createMuxer(format: Format, config: VideoEncoderConfig, audio: boolean) {
  const video = { width: config.width, height: config.height, frameRate: config.framerate }
  if (format === 'mp4') {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')
    return new Muxer({
      target: new ArrayBufferTarget(),
      video: { ...video, codec: 'avc' },
      audio: audio ? { ...stereo, codec: 'aac' } : undefined,
      fastStart: false,
    })
  }
  const { Muxer, ArrayBufferTarget } = await import('webm-muxer')
  return new Muxer({
    target: new ArrayBufferTarget(),
    video: { ...video, codec: config.codec === 'vp8' ? 'V_VP8' : 'V_VP9' },
    audio: audio ? { ...stereo, codec: 'A_OPUS' } : undefined,
  })
}

// Some Windows Firefox encoders duplicate both NAL headers in avcC even
// though the keyframe itself is valid. Match only that single-SPS/PPS layout.
function avcMetadata(meta?: EncodedVideoChunkMetadata): EncodedVideoChunkMetadata | undefined {
  const config = meta?.decoderConfig
  const description = config?.description
  if (!description) return meta
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description)
  if (bytes.length < 19 || bytes[0] !== 1 || (bytes[5] & 31) !== 1) return meta
  if (
    bytes[8] !== 0x67 ||
    bytes[9] !== 0x67 ||
    !bytes.subarray(1, 4).every((b, i) => bytes[10 + i] === b)
  )
    return meta
  const spsSize = bytes[6] * 256 + bytes[7]
  const pps = 8 + spsSize
  if (spsSize < 6 || bytes[pps] !== 1 || bytes[pps + 3] !== 0x68 || bytes[pps + 4] !== 0x68) return meta
  const ppsSize = bytes[pps + 1] * 256 + bytes[pps + 2]
  if (ppsSize < 3 || pps + 3 + ppsSize > bytes.length) return meta
  const fixed = new Uint8Array(bytes.length - 2)
  fixed.set(bytes.subarray(0, 8))
  fixed.set(bytes.subarray(9, pps + 3), 8)
  fixed.set(bytes.subarray(pps + 4), pps + 2)
  fixed[4] |= 0xfc
  fixed[5] |= 0xe0
  const view = new DataView(fixed.buffer)
  view.setUint16(6, spsSize - 1)
  view.setUint16(pps, ppsSize - 1)
  return { ...meta, decoderConfig: { ...config, description: fixed } }
}

// mp4-muxer 5 stores two's-complement composition offsets in a version 0
// (unsigned) ctts box. B-frames need the signed version 1 interpretation.
// Walk container boundaries only, skipping the potentially very large mdat.
function markSignedOffsets(buffer: ArrayBuffer) {
  const data = new DataView(buffer)
  const path = ['moov', 'trak', 'mdia', 'minf', 'stbl', 'ctts']
  function visit(start: number, end: number, depth: number): boolean {
    for (let i = start; i + 8 <= end;) {
      const size = data.getUint32(i)
      const header = size === 1 ? 16 : 8
      if (i + header > end) return false
      const length = size === 1 ? Number(data.getBigUint64(i + 8)) : size
      if (length < header || i + length > end) return false
      const type = String.fromCharCode(...new Uint8Array(buffer, i + 4, 4))
      if (type === path[depth]) {
        if (type === 'ctts') {
          data.setUint8(i + header, 1)
          return true
        }
        if (visit(i + header, i + length, depth + 1)) return true
      }
      i += length
    }
    return false
  }
  if (!visit(0, buffer.byteLength, 0))
    throw new Error(t('无法写入视频帧时间，请尝试 WebM。', 'Cannot write frame timing. Try WebM.'))
}

async function waitForCapacity(encoder: VideoEncoder | AudioEncoder, signal: AbortSignal) {
  while (encoder.encodeQueueSize > 8) {
    signal.throwIfAborted()
    await interruptible(
      new Promise<void>((resolve) => {
        encoder.addEventListener('dequeue', () => resolve(), { once: true, signal })
      }),
      signal,
    )
  }
  signal.throwIfAborted()
}

function encodeAudio(encoder: AudioEncoder, buffer: AudioBuffer, offset: number, length: number) {
  const data = new Float32Array(length * 2)
  for (let ch = 0; ch < 2; ch++)
    data.set(buffer.getChannelData(ch).subarray(offset, offset + length), ch * length)
  const audio = new AudioData({
    ...stereo,
    format: 'f32-planar',
    data,
    numberOfFrames: length,
    timestamp: Math.round((offset * 1e6) / stereo.sampleRate),
  })
  try {
    encoder.encode(audio)
  } finally {
    audio.close()
  }
}

interface OfflineOptions {
  canvas: HTMLCanvasElement
  project: Project
  range: Range
  format: Format
  fps: number
  quality?: number
  signal: AbortSignal
  drawFrame: (time: number, signal: AbortSignal) => Promise<void>
  onProgress: (progress: number) => void
}

export async function exportWebCodecs(options: OfflineOptions): Promise<Blob> {
  const { canvas, project, range, format, fps, quality, drawFrame, onProgress } = options
  const failure = new AbortController()
  const signal = AbortSignal.any([options.signal, failure.signal])
  const error = (reason: unknown) => failure.abort(reason)
  signal.throwIfAborted()
  const seconds = range.end - range.start
  const count = Math.ceil(seconds * fps - 1e-6)
  if (!Number.isFinite(count) || count < 1)
    throw new Error(t('时间线上还没有片段', 'The timeline is empty.'))
  const formats = await interruptible(
    probeOfflineFormats(canvas.width, canvas.height, fps, quality),
    signal,
  )
  const config = formats[format]
  if (!config)
    throw new Error(
      t('当前浏览器不支持此格式的离线导出', 'Offline export is unavailable for this format.'),
    )
  onProgress(0)
  let buffer: AudioBuffer | undefined
  if (config.audio && hasProjectAudio(project, range)) {
    const mixed = await mixProjectAudio(project, range, stereo.sampleRate, signal)
    if (mixed.getChannelData(0).some(Boolean) || mixed.getChannelData(1).some(Boolean)) buffer = mixed
  }
  const muxer = await interruptible(createMuxer(format, config.video, !!buffer), signal)
  let video: VideoEncoder | undefined
  let audio: AudioEncoder | undefined
  let written = 0
  let signedOffsets = false
  const tick = (i: number) => Math.round(Math.min(i / fps, seconds) * 1e6)
  try {
    signal.throwIfAborted()
    let firstVideoTimestamp: number | undefined
    video = new VideoEncoder({
      error,
      output(chunk, metadata) {
        if (signal.aborted) return
        try {
          // Some Firefox encoders shift even a zero-based input by one frame.
          firstVideoTimestamp ??= chunk.timestamp
          const pts = chunk.timestamp - firstVideoTimestamp
          if (format === 'mp4') {
            // H.264 B-frames arrive in decode order, with presentation times
            // that can go backwards. Our constant-rate decode clock never does.
            const offset = pts - tick(written)
            if (offset < -0.5e6 / fps) signedOffsets = true
            muxer.addVideoChunk(chunk, avcMetadata(metadata), pts, offset)
          } else muxer.addVideoChunk(chunk, metadata, pts)
          onProgress(Math.min(++written / count, 0.99))
        } catch (e) {
          error(e)
        }
      },
    })
    video.configure(config.video)
    if (buffer && config.audio) {
      let first: number | undefined
      audio = new AudioEncoder({
        error,
        output(chunk, metadata) {
          if (signal.aborted) return
          try {
            // Codec priming can give the first AAC or Opus packet a negative timestamp.
            first ??= chunk.timestamp
            muxer.addAudioChunk(chunk, metadata, chunk.timestamp - first)
          } catch (e) {
            error(e)
          }
        },
      })
      audio.configure(config.audio)
    }
    const keyInterval = Math.max(1, Math.round(fps * 2))
    const chunkSize = format === 'mp4' ? 1024 : 960
    let offset = 0
    for (let i = 0; i < count; i++) {
      await waitForCapacity(video, signal)
      await interruptible(drawFrame(range.start + i / fps, signal), signal)
      signal.throwIfAborted()
      const frame = new VideoFrame(canvas, { timestamp: tick(i), duration: tick(i + 1) - tick(i) })
      try {
        video.encode(frame, { keyFrame: i % keyInterval === 0 })
      } finally {
        frame.close()
      }
      // Feed both tracks together so the muxer needn't queue an entire soundtrack.
      if (audio && buffer) {
        const until = Math.min(buffer.length, ((i + 1) * stereo.sampleRate) / fps)
        while (offset < until) {
          await waitForCapacity(audio, signal)
          const length = Math.min(chunkSize, buffer.length - offset)
          encodeAudio(audio, buffer, offset, length)
          offset += length
        }
      }
    }
    signal.throwIfAborted()
    await interruptible(Promise.all([video.flush(), audio?.flush()]), signal)
    signal.throwIfAborted()
    if (written !== count) throw new Error(t('视频编码未完成', 'Video encoding did not finish.'))
    muxer.finalize()
    const bytes = muxer.target.buffer
    if (signedOffsets) markSignedOffsets(bytes)
    if (format === 'webm') {
      // webm-muxer 5 writes the start of the last packet as the segment duration.
      const header = String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 1024)))
      const scale = header.indexOf('\x2a\xd7\xb1\x83\x0f\x42\x40')
      const duration = header.indexOf('\x44\x89\x88', scale)
      if (scale >= 0 && duration > scale && duration + 11 <= header.length)
        new DataView(bytes).setFloat64(duration + 3, seconds * 1000)
    }
    const blob = new Blob([bytes], { type: 'video/' + format })
    onProgress(1)
    return blob
  } finally {
    if (video && video.state !== 'closed') video.close()
    if (audio && audio.state !== 'closed') audio.close()
  }
}
