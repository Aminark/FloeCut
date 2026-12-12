import { music, sample, uid, type Asset } from './model'
import { t } from './i18n'

export const builtins = new Map([...sample().assets, ...music].map((a) => [a.id, a]))

const columns = 1200
const maxAudioBytes = 32 * 1024 * 1024

export async function waveform(src: string): Promise<number[]> {
  const response = await fetch(src)
  if (!response.ok || Number(response.headers.get('content-length')) > maxAudioBytes) return []
  const data = await response.arrayBuffer()
  if (data.byteLength > maxAudioBytes) return []

  // 波形只用于显示，降低采样率可以减少解码缓冲区的内存占用。
  const context = new OfflineAudioContext(1, 1, 12000)
  const buffer = await context.decodeAudioData(data)
  const peaks = Array<number>(columns).fill(0)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const samples = buffer.getChannelData(ch)
    for (let i = 0; i < columns; i++) {
      const end = Math.floor(((i + 1) * samples.length) / columns)
      for (let j = Math.floor((i * samples.length) / columns); j < end; j++) {
        peaks[i] = Math.max(peaks[i], Math.abs(samples[j]))
      }
    }
  }
  const max = Math.max(...peaks)
  return max ? peaks.map((value) => value / max) : peaks
}

function thumbnail(source: HTMLImageElement | HTMLVideoElement, size = 320) {
  const [width, height] =
    source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight]
  const scale = Math.min(1, size / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error()
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.78)
}

function waitFor(media: HTMLMediaElement, ready: () => boolean, timeout = 8000) {
  return new Promise<void>((resolve, reject) => {
    const listeners = new AbortController()
    const timer = window.setTimeout(fail, timeout)
    function clear() {
      window.clearTimeout(timer)
      listeners.abort()
    }
    function fail() {
      clear()
      reject(new Error())
    }
    function check() {
      if (media.error) return fail()
      if (ready()) {
        clear()
        resolve()
      }
    }
    for (const event of ['loadedmetadata', 'loadeddata', 'durationchange', 'seeked', 'error']) {
      media.addEventListener(event, check, { signal: listeners.signal })
    }
    check()
  })
}

async function filmstrip(video: HTMLVideoElement) {
  const ready = () => !video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  if (video.currentTime > 0) video.currentTime = 0
  await waitFor(video, ready)
  const thumb = thumbnail(video)
  const frames = [thumbnail(video, 160)]
  const deadline = performance.now() + 2000
  for (let i = 1; i < 8 && performance.now() < deadline; i++) {
    try {
      video.currentTime = (video.duration * i) / 8
      await waitFor(video, ready, deadline - performance.now())
      frames.push(thumbnail(video, 160))
    } catch {
      // 长视频定位较慢时，保留已经提取的帧。
      break
    }
  }
  return { thumb, frames }
}

export async function importFile(file: File): Promise<Asset> {
  const src = URL.createObjectURL(file)
  const base = { id: uid(), name: file.name, file, src }
  const media = document.createElement('video')
  try {
    if (
      file.type.startsWith('image/') ||
      /\.(jpe?g|png|webp|avif|gif|bmp|svg|heic|jfif)$/i.test(file.name)
    ) {
      const image = new Image()
      image.src = src
      await image.decode()
      return { ...base, kind: 'image', duration: 4, thumb: thumbnail(image) }
    }

    media.preload = 'auto'
    media.muted = true
    media.playsInline = true
    media.src = src
    await waitFor(media, () => media.readyState >= HTMLMediaElement.HAVE_METADATA)
    const hasDuration = () => Number.isFinite(media.duration) && media.duration > 0
    if (!hasDuration()) {
      // 流式 WebM 可能没有写入时长，定位到末尾触发浏览器计算。
      media.currentTime = 1e9
      await waitFor(media, hasDuration)
    }
    const duration = media.duration
    if (media.videoWidth && media.videoHeight) {
      return { ...base, kind: 'video', duration, ...(await filmstrip(media)) }
    }
    const peaks =
      file.size <= maxAudioBytes && duration <= 600 ? await waveform(src).catch(() => []) : []
    return { ...base, kind: 'audio', duration, peaks }
  } catch {
    URL.revokeObjectURL(src)
    throw new Error(
      t(
        `无法导入「${file.name}」，请检查文件是否完整或更换浏览器支持的格式`,
        `Could not import “${file.name}”. Check the file or use a format your browser supports.`,
      ),
    )
  } finally {
    media.removeAttribute('src')
    media.load()
  }
}
