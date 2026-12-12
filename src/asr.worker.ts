import type {
  AutomaticSpeechRecognitionPipeline,
  Tensor,
  WhisperTokenizer,
} from '@huggingface/transformers'
import wasmUrl from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url'
import type { AsrReply, AsrRequest } from './localAsr'

const send = (reply: AsrReply) => self.postMessage(reply)
const sampleRate = 16000
const windowSeconds = 30
const overlapSeconds = 5

// Transformers.js 3.8 defaults to English if language is omitted. As in Whisper, score
// only language tokens after the start token, using one window of the original audio.
async function detectLanguage(
  asr: AutomaticSpeechRecognitionPipeline,
  samples: Float32Array,
  TensorClass: typeof Tensor,
) {
  const config = asr.model.generation_config
  if (!config || !('lang_to_id' in config)) throw new Error('Missing Whisper language tokens')
  const start = Math.max(
    0,
    samples.findIndex((value) => Math.abs(value) > 0.002),
  )
  const { input_features } = await asr.processor(
    samples.subarray(start, start + windowSeconds * sampleRate),
  )
  const decoder_input_ids = new TensorClass('int64', [BigInt(config.decoder_start_token_id)], [1, 1])
  const { logits } = await asr.model({ input_features, decoder_input_ids })
  const [token] = Object.entries(config.lang_to_id as Record<string, number>).reduce(
    (best, candidate) => (logits.data[candidate[1]] > logits.data[best[1]] ? candidate : best),
  )
  return token.slice(2, -2) // <|zh|> → zh
}

self.onmessage = async ({ data: { samples, language } }: MessageEvent<AsrRequest>) => {
  let stage: 'load' | 'recognize' = 'load'
  try {
    const { env, pipeline, Tensor, WhisperTextStreamer } = await import('@huggingface/transformers')
    env.allowLocalModels = false
    if (import.meta.env.VITE_WHISPER_HOST) env.remoteHost = import.meta.env.VITE_WHISPER_HOST
    const wasm = env.backends.onnx.wasm!
    wasm.wasmPaths = { wasm: wasmUrl }
    wasm.numThreads = 1

    // Downloads run concurrently. Count each file once, and throttle progress events.
    const bytes = new Map<string, number>()
    let lastMB = 0
    const asr = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
      device: 'wasm',
      dtype: 'q8',
      progress_callback(info) {
        if (info.status !== 'progress') return
        bytes.set(info.file, info.loaded)
        const mb = Math.floor([...bytes.values()].reduce((sum, n) => sum + n, 0) / 1e6)
        if (mb > lastMB) {
          lastMB = mb
          send({ type: 'loading', mb })
        }
      },
    })

    stage = 'recognize'
    const step = windowSeconds - 2 * overlapSeconds
    const total = 1 + Math.max(0, Math.ceil((samples.length / sampleRate - windowSeconds) / step))
    let current = 1
    send({ type: 'recognizing', current, total })
    const result = await asr(samples, {
      language: language === 'auto' ? await detectLanguage(asr, samples, Tensor) : language,
      task: 'transcribe',
      return_timestamps: true,
      chunk_length_s: windowSeconds,
      stride_length_s: overlapSeconds,
      streamer: new WhisperTextStreamer(asr.tokenizer as WhisperTokenizer, {
        skip_prompt: true,
        // The default callback prints the transcript to the browser console.
        callback_function: () => {},
        on_finalize() {
          if (current < total) send({ type: 'recognizing', current: ++current, total })
        },
      }),
    })
    const output = Array.isArray(result) ? result[0] : result
    send({ type: 'result', chunks: output?.chunks ?? [] })
  } catch (error) {
    console.error('Whisper', stage, error)
    send({ type: 'error', stage })
  }
}
