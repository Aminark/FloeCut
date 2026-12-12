import { afterEach, expect, it, vi } from 'vitest'
import { language, setLanguage } from '../src/i18n'
import { transcribeLocal, type AsrReply } from '../src/localAsr'

const originalLanguage = language()
afterEach(() => {
  vi.unstubAllGlobals()
  setLanguage(originalLanguage)
})

function start() {
  const postMessage = vi.fn()
  const terminate = vi.fn()
  let respond: (data: AsrReply) => void
  class TestWorker {
    postMessage = postMessage
    terminate = terminate
    onmessage!: (event: { data: AsrReply }) => void
    constructor() {
      respond = (data) => this.onmessage({ data })
    }
  }
  vi.stubGlobal('Worker', TestWorker)
  const controller = new AbortController()
  const progress = vi.fn()
  const samples = new Float32Array(16000 * 3).fill(0.25)
  const result = transcribeLocal(samples, 'auto', controller.signal, progress)
  return { postMessage, terminate, respond: respond!, progress, samples, controller, result }
}

it('does not start a worker on silence, empty audio or an already cancelled request', async () => {
  const worker = vi.fn()
  vi.stubGlobal('Worker', worker)
  for (const length of [0, 16000])
    await expect(
      transcribeLocal(new Float32Array(length), 'en', new AbortController().signal, vi.fn()),
    ).rejects.toThrow(/人声|speech/)
  await expect(
    transcribeLocal(new Float32Array([1]), 'en', AbortSignal.abort(), vi.fn()),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(worker).not.toHaveBeenCalled()
})

it('reports localized progress, fills open timestamps and clamps timestamps to the clip', async () => {
  setLanguage('zh')
  const { postMessage, terminate, respond, progress, samples, result } = start()
  expect(postMessage).toHaveBeenCalledWith({ samples, language: 'auto' })
  respond({ type: 'loading', mb: 21 })
  respond({ type: 'recognizing', current: 1, total: 2 })
  expect(progress).toHaveBeenCalledWith('正在加载模型 · 21 MB')
  expect(progress).toHaveBeenCalledWith('正在本地识别 · 1/2')
  respond({
    type: 'result',
    chunks: [
      { timestamp: [null, null], text: ' 一 ' },
      { timestamp: [1, 2], text: '二' },
      { timestamp: [1.9, 4], text: '三' },
      { timestamp: [4, null], text: '超出时间' },
    ],
  })
  await expect(result).resolves.toEqual([
    { start: 0, end: 1, text: '一' },
    { start: 1, end: 2, text: '二' },
    { start: 2, end: 3, text: '三' },
  ])
  expect(terminate).toHaveBeenCalledOnce()
})

it('rejects empty or invalid captions instead of inserting blank clips', async () => {
  const { terminate, respond, result } = start()
  respond({
    type: 'result',
    chunks: [
      { timestamp: [1, null], text: ' ' },
      { timestamp: [2, 1], text: 'invalid' },
    ],
  })
  await expect(result).rejects.toThrow(/人声|speech/)
  expect(terminate).toHaveBeenCalledOnce()
})

it('terminates the worker while downloading or inferring on cancellation', async () => {
  const { terminate, controller, result } = start()
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(terminate).toHaveBeenCalledOnce()
})

it.each(['load', 'recognize'] as const)(
  'explains %s failures and releases the worker',
  async (stage) => {
    setLanguage('en')
    const { terminate, respond, result } = start()
    respond({ type: 'error', stage })
    await expect(result).rejects.toThrow(stage === 'load' ? /network/ : /shorten/)
    expect(terminate).toHaveBeenCalledOnce()
  },
)
