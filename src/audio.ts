import { t } from './i18n'
import { evaluateClip } from './keyframes'
import { clamp, end, makeClip, uid, type Asset, type Clip, type Project, type Track } from './model'

const sampleRate = 48000

export async function decodeSound(a: Asset) {
  try {
    const bytes = a.file ? await a.file.arrayBuffer() : await (await fetch(a.src)).arrayBuffer()
    return await new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(bytes)
  } catch {
    throw new Error(
      t(
        '无法解码声音，请确认素材包含浏览器支持的音轨',
        'Cannot decode audio. Check that the file contains an audio track your browser supports.',
      ),
    )
  }
}

export function gainAt(c: Clip, local: number) {
  const fade = Math.min(
    1,
    c.fadeIn ? local / c.fadeIn : 1,
    c.fadeOut ? (c.length - local) / c.fadeOut : 1,
  )
  return (Math.max(0, fade) * evaluateClip(c, local).volume) / 100
}

export const neutralSound = { low: 0, mid: 0, high: 0, pan: 0, highpass: false }

// Preview, full mixes and individual clip exports share the same filter chain.
export function soundStrip(ctx: BaseAudioContext, input: AudioNode, stereo = true) {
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
  const pan = stereo ? ctx.createStereoPanner() : undefined
  const output = ctx.createGain()
  output.gain.value = 0
  input.connect(cut).connect(low).connect(mid).connect(high)
  if (pan) high.connect(pan).connect(output)
  else high.connect(output)
  return {
    output,
    setSound(s = neutralSound) {
      cut.frequency.value = s.highpass ? 95 : 0
      low.gain.value = s.low
      mid.gain.value = s.mid
      high.gain.value = s.high
      if (pan) pan.pan.value = s.pan / 100
    },
    disconnect() {
      for (const node of [input, cut, low, mid, high, pan, output]) node?.disconnect()
    },
  }
}

export function scheduleGain(gain: AudioParam, clip: Clip, when: number, local: number, span: number) {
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

// Render only the chosen clip, keeping the source file untouched.
export async function renderSound(buffer: AudioBuffer, c: Clip) {
  const samples = Math.max(1, Math.round(c.length * sampleRate))
  // Preserve mono unless a pan setting requires independent left and right channels.
  const channels = c.sound?.pan ? 2 : Math.min(2, buffer.numberOfChannels)
  const context = new OfflineAudioContext(channels, samples, sampleRate)
  const source = context.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = c.rate
  const strip = soundStrip(context, source, channels === 2)
  strip.setSound(c.sound)
  scheduleGain(strip.output.gain, c, 0, 0, c.length)
  strip.output.connect(context.destination)
  source.start(0, c.offset)
  return context.startRendering()
}

type Samples = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>

export function peakVolume(buffer: Samples, c: Clip) {
  let peak = 0
  const lo = Math.round(c.offset * buffer.sampleRate)
  const hi = Math.min(buffer.length, Math.round((c.offset + c.length * c.rate) * buffer.sampleRate))
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch)
    for (let i = lo; i < hi; i++) peak = Math.max(peak, Math.abs(data[i]))
  }
  if (!peak) throw new Error(t('所选片段没有可检测的声音', 'No audio detected in the selected clip'))
  return clamp(Math.round((100 * 10 ** (-1 / 20)) / peak), 1, 200)
}

export function wavFile(buffer: Samples, name: string, fullLength = buffer.length) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, ch) =>
    buffer.getChannelData(ch),
  )
  const stride = channels.length * 2
  if (fullLength * stride > 0xffffffff - 36)
    throw new Error(
      t('文件超过 WAV 长度限制，请缩短片段', 'File exceeds the WAV size limit. Shorten the clip.'),
    )
  const bytes = new DataView(new ArrayBuffer(44 + fullLength * stride))
  function label(offset: number, text: string) {
    for (let i = 0; i < text.length; i++) bytes.setUint8(offset + i, text.charCodeAt(i))
  }
  label(0, 'RIFF')
  bytes.setUint32(4, bytes.byteLength - 8, true)
  label(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, channels.length, true)
  bytes.setUint32(24, buffer.sampleRate, true)
  bytes.setUint32(28, buffer.sampleRate * stride, true)
  bytes.setUint16(32, stride, true)
  bytes.setUint16(34, 16, true)
  label(36, 'data')
  bytes.setUint32(40, bytes.byteLength - 44, true)
  let cursor = 44
  for (let i = 0; i < Math.min(buffer.length, fullLength); i++) {
    for (const data of channels) {
      const n = clamp(data[i], -1, 1)
      bytes.setInt16(cursor, Math.round(n * (n < 0 ? 32768 : 32767)), true)
      cursor += 2
    }
  }
  return new File([bytes], name + '.wav', { type: 'audio/wav' })
}

// Reuse an empty interval first. No existing music moves when adding a voice-over.
export function audioInsert(p: Project, asset: Asset, start: number, original?: Clip) {
  let tracks = p.tracks
  const length = original?.length ?? asset.duration
  let track = tracks.find(
    (t) =>
      t.kind === 'audio' &&
      !t.muted &&
      !t.hidden &&
      !t.locked &&
      !p.clips.some((c) => c.track === t.id && c.start < start + length && end(c) > start),
  )
  if (!track) {
    track = { kind: 'audio', id: uid() } satisfies Track
    const index = tracks.findIndex((t) => t.kind === 'audio')
    tracks = tracks.slice()
    tracks.splice(index < 0 ? tracks.length : index, 0, track)
  }
  const clip = makeClip(track.id, start, length, {
    asset: asset.id,
    ...(original && {
      volume: original.volume,
      offset: original.offset,
      rate: original.rate,
      fadeIn: original.fadeIn,
      fadeOut: original.fadeOut,
      sound: original.sound,
      keyframes: original.keyframes,
      easing: original.easing,
    }),
  })
  const clips = p.clips.map((c) =>
    c.id === original?.id
      ? { ...c, volume: 0, keyframes: c.keyframes?.map((k) => ({ ...k, volume: 0 })) }
      : c,
  )
  return { changes: { assets: [asset, ...p.assets], tracks, clips: [...clips, clip] }, clip }
}
