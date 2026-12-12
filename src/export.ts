import { t } from './i18n'

export type Format = 'mp4' | 'webm'
export type ExportFormat = Format | 'gif' | 'wav'
export type ExportMode = 'auto' | 'offline' | 'realtime'

export function videoBitrate(width: number, height: number, fps: number, quality = 1) {
  // Keep 4K60 high quality within the 120 Mbps ceiling of VP9 level 5.1.
  return Math.min(120_000_000, Math.round(Math.max(1_500_000, width * height * fps * 0.18) * quality))
}

// H.264 Annex A uses 16×16 macroblocks. The codec string encodes level_idc in hex.
// Include the 21:9 canvas, whose long side can exceed 4096 pixels at 2160p.
export function avcLevel(width: number, height: number, fps: number, bitrate: number) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
  const rate = blocks * fps
  if (blocks <= 8192 && rate <= 245760 && bitrate <= 20_000_000) return '28' // 4.0
  if (blocks <= 8704 && rate <= 522240 && bitrate <= 50_000_000) return '2a' // 4.2
  if (blocks <= 22080 && rate <= 589824) return '32' // 5.0
  if (blocks <= 36864 && rate <= 983040) return '33' // 5.1
  if (blocks <= 36864 && rate <= 2073600) return '34' // 5.2
  return '3c' // 6.0
}

interface ExportOptions {
  canvas: HTMLCanvasElement
  audio: MediaStream
  duration: number
  fps: number
  quality?: number
  format: Format
  signal: AbortSignal
  onProgress: (progress: number) => void
  start: () => Promise<void>
  stop: () => void
}

function recordingType(format: Format, width: number, height: number, fps: number, quality?: number) {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function' ||
    typeof HTMLCanvasElement === 'undefined' ||
    !HTMLCanvasElement.prototype.captureStream
  )
    return
  const level = avcLevel(width, height, fps, videoBitrate(width, height, fps, quality))
  const types =
    format === 'mp4'
      ? [`video/mp4;codecs=avc1.4200${level},mp4a.40.2`, 'video/mp4']
      : ['video/webm;codecs=vp8,opus', 'video/webm']
  return types.find((type) => MediaRecorder.isTypeSupported(type))
}

export function availableFormats(width = 1280, height = 720, fps = 30, quality = 1): Format[] {
  return (['mp4', 'webm'] as const).filter((f) => recordingType(f, width, height, fps, quality))
}

// MediaRecorder 写入流式 WebM。只补已知的毫秒时间基，保留原始音视频块。
async function finalizeWebM(blob: Blob, milliseconds: number) {
  const header = new Uint8Array(await blob.slice(0, 1024).arrayBuffer())
  const bytes = String.fromCharCode(...header)
  const info = bytes.indexOf('\x15\x49\xa9\x66')
  const scale = bytes.indexOf('\x2a\xd7\xb1\x83\x0f\x42\x40')
  if (info < 0 || scale < info + 5) return blob

  const field = new Uint8Array(11)
  field.set([0x44, 0x89, 0x88]) // Duration, float64
  new DataView(field.buffer).setFloat64(3, milliseconds)
  const offset = scale + 7
  if (offset + field.length > header.length) return blob
  if (bytes.startsWith('\x44\x89\x88', offset)) {
    // Firefox 预留了时长字段。
    header.set(field, offset)
  } else {
    // Chromium 使用单字节 Info 长度，无索引、无时长字段。
    const size = header[info + 4]
    if (size < 0x80 || size + field.length >= 0xff || bytes.includes('\x11\x4d\x9b\x74')) return blob
    const infoEnd = info + 5 + (size & 0x7f)
    if (offset > infoEnd || bytes.slice(info, infoEnd).includes('\x44\x89')) return blob
    header[info + 4] += field.length
    return new Blob([header.subarray(0, offset), field, blob.slice(offset)], { type: blob.type })
  }
  return new Blob([header, blob.slice(header.length)], { type: blob.type })
}

export async function exportVideo(options: ExportOptions): Promise<Blob> {
  const { canvas, audio, duration, fps, format, signal, onProgress, start, stop } = options
  signal.throwIfAborted()
  const mimeType = recordingType(format, canvas.width, canvas.height, fps, options.quality)
  if (!mimeType)
    throw new Error(t('当前浏览器不支持该导出格式', 'This browser does not support this export format.'))
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error(t('时间线上还没有片段', 'The timeline is empty.'))

  const video = canvas.captureStream(fps)
  const sound = audio.getAudioTracks().filter((track) => track.readyState === 'live')
  const stream = new MediaStream([...video.getVideoTracks(), ...sound])
  const listeners = new AbortController()
  const chunks: Blob[] = []
  let timer: number | undefined
  let progress: number | undefined
  let timeout: number | undefined
  let finished = false
  try {
    const encoder = new MediaRecorder(stream, {
      mimeType: sound.length ? mimeType : mimeType.split(',')[0],
      videoBitsPerSecond: videoBitrate(canvas.width, canvas.height, fps, options.quality),
      audioBitsPerSecond: 192_000,
    })
    listeners.signal.addEventListener('abort', () => {
      if (encoder.state === 'recording') encoder.stop()
    })
    await new Promise<void>((resolve, reject) => {
      const events = { signal: listeners.signal }
      const checkVisibility = () => {
        if (document.hidden)
          reject(
            new Error(
              t(
                '页面进入后台，导出已停止。请保持页面可见并重新导出',
                'Export stopped when the page was hidden. Keep this tab visible and try again.',
              ),
            ),
          )
      }
      signal.addEventListener('abort', () => reject(signal.reason), events)
      document.addEventListener('visibilitychange', checkVisibility, events)
      if (document.hidden) return checkVisibility()
      encoder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      encoder.onerror = () =>
        reject(
          new Error(
            t(
              '视频编码失败，请降低分辨率或更换导出格式',
              'Video encoding failed. Try a lower resolution or another format.',
            ),
          ),
        )
      encoder.onstop = () => {
        if (!chunks.length || !finished)
          reject(new Error(t('录制意外结束，请重试', 'Recording stopped unexpectedly. Try again.')))
        else resolve()
      }
      const length = duration * 1000
      timeout = window.setTimeout(
        () =>
          reject(
            new Error(
              t('视频编码超时，请降低分辨率后重试', 'Encoding timed out. Try a lower resolution.'),
            ),
          ),
        length + 15000,
      )
      encoder.start(1000)
      start().then(() => {
        if (listeners.signal.aborted) return
        const from = performance.now()
        progress = window.setInterval(
          () => onProgress(Math.min((performance.now() - from) / length, 0.99)),
          100,
        )
        timer = window.setTimeout(() => {
          if (encoder.state !== 'recording') return
          finished = true
          encoder.stop()
        }, length)
      }, reject)
    })
    const file = new Blob(chunks, { type: 'video/' + format })
    const result = format === 'webm' ? await finalizeWebM(file, duration * 1000) : file
    signal.throwIfAborted()
    onProgress(1)
    return result
  } finally {
    listeners.abort()
    window.clearInterval(progress)
    window.clearTimeout(timer)
    window.clearTimeout(timeout)
    // 音轨属于编辑器，同一条音轨可以继续预览和导出。
    video.getTracks().forEach((track) => track.stop())
    stop()
  }
}
