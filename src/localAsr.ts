import { t } from './i18n'

// Whisper Tiny multilingual Q8 weights (40.84 MB), tokenizer and configuration.
export const modelSize = '44 MB'

type Segment = { start: number; end: number; text: string }
type Chunk = { timestamp: [number | null, number | null]; text: string }
export type AsrRequest = { samples: Float32Array; language: string }
export type AsrReply =
  | { type: 'loading'; mb: number }
  | { type: 'recognizing'; current: number; total: number }
  | { type: 'result'; chunks: Chunk[] }
  | { type: 'error'; stage: 'load' | 'recognize' }

function noSpeech() {
  return new Error(
    t('未识别到人声，请检查音频和语言', 'No speech detected. Check the audio and language.'),
  )
}

function captions(chunks: Chunk[], duration: number) {
  const segments: Segment[] = []
  for (const [i, chunk] of chunks.entries()) {
    const text = chunk.text.trim()
    const previousEnd = segments.at(-1)?.end ?? 0
    const [from, to] = chunk.timestamp
    const start = Math.max(previousEnd, from ?? previousEnd)
    // Whisper can leave the last timestamp open or predict into the padded silence.
    const end = Math.min(duration, to ?? chunks[i + 1]?.timestamp[0] ?? duration)
    if (text && end > start) segments.push({ start, end, text })
  }
  if (!segments.length) throw noSpeech()
  return segments
}

/** Mono 16 kHz PCM in, seconds relative to the beginning of the supplied audio out. */
export async function transcribeLocal(
  samples: Float32Array,
  language: string,
  signal: AbortSignal,
  onProgress: (message: string) => void,
): Promise<Segment[]> {
  signal.throwIfAborted()
  if (!samples.some((value) => Math.abs(value) > 0.0001)) throw noSpeech()
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined')
    throw new Error(t('当前浏览器不支持本地识别', 'Local transcription is unavailable in this browser.'))

  const duration = samples.length / 16000
  const worker = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' })
  const failed = () =>
    new Error(t('本地识别失败，请重试或缩短片段', 'Recognition failed. Retry or shorten the clip.'))
  let cancel: () => void
  try {
    const chunks = await new Promise<Chunk[]>((resolve, reject) => {
      cancel = () => reject(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
      worker.onerror = worker.onmessageerror = () => reject(failed())
      worker.onmessage = ({ data }: MessageEvent<AsrReply>) => {
        switch (data.type) {
          case 'loading':
            onProgress(t('正在加载模型', 'Loading model') + ' · ' + data.mb + ' MB')
            break
          case 'recognizing':
            onProgress(
              t('正在本地识别', 'Transcribing locally') + ' · ' + data.current + '/' + data.total,
            )
            break
          case 'result':
            resolve(data.chunks)
            break
          case 'error':
            reject(
              data.stage === 'load'
                ? new Error(
                    t(
                      '模型加载失败，请检查网络和可用空间',
                      'Model failed to load. Check the network and free space.',
                    ),
                  )
                : failed(),
            )
            break
        }
      }
      onProgress(t('正在加载本地识别引擎', 'Loading the local speech engine'))
      worker.postMessage({ samples, language } satisfies AsrRequest)
    })
    return captions(chunks, duration)
  } finally {
    signal.removeEventListener('abort', cancel!)
    // Terminates pending network requests and WASM inference even in the middle of a chunk.
    worker.terminate()
  }
}
