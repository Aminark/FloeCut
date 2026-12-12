import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { wavFile } from '../src/audio'
import { language, setLanguage } from '../src/i18n'
import { synthesizeLines, translateLines, type ServiceSettings } from '../src/languageService'

const locale = language()
const local: ServiceSettings = {
  baseUrl: 'http://localhost:8000/v1/',
  apiKey: '',
  model: 'test-model',
  voice: 'voice-1',
}
const request = vi.fn<typeof fetch>()
const progress = vi.fn()
let controller: AbortController

beforeEach(() => {
  controller = new AbortController()
  setLanguage('zh')
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  setLanguage(locale)
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function chat(content: string) {
  return Response.json({ choices: [{ message: { content } }] })
}

function speak(samples = 10) {
  const file = wavFile(
    {
      sampleRate: 24000,
      numberOfChannels: 1,
      length: samples,
      getChannelData: () => new Float32Array(samples).fill(0.1),
    },
    'line',
  )
  return new Response(file, { headers: { 'Content-Type': 'application/octet-stream' } })
}

describe('字幕服务请求', () => {
  it.each([
    'http://example.org/v1',
    'http://localhost.example.org/v1',
    'file:///app',
    'https://user:pass@example.org/v1',
    'https://example.org/v1?token=example',
    'https://example.org/v1#fragment',
    '/no-host',
  ])('不向 %s 发送字幕或凭证', async (baseUrl) => {
    await expect(
      translateLines(['hello'], 'en', { ...local, baseUrl }, controller.signal, progress),
    ).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
  })

  it('拒绝缺失的模型、目标语言、音色与空白字幕，空列表直接返回', async () => {
    const signal = controller.signal
    await expect(translateLines([], 'en', local, signal, progress)).resolves.toEqual([])
    await expect(synthesizeLines([], local, signal, progress)).resolves.toEqual([])
    await expect(translateLines(['x'], ' ', local, signal, progress)).rejects.toThrow('语言')
    await expect(translateLines(['x'], 'en', { ...local, model: '' }, signal, progress)).rejects.toThrow(
      '模型',
    )
    await expect(synthesizeLines(['x'], { ...local, voice: ' ' }, signal, progress)).rejects.toThrow(
      '音色',
    )
    await expect(synthesizeLines(['x', ' '], local, signal, progress)).rejects.toThrow('空白')
    await expect(synthesizeLines(['x', '中'.repeat(4097)], local, signal, progress)).rejects.toThrow(
      '4096',
    )
    expect(request).not.toHaveBeenCalled()
  })

  it('只用请求头传递临时密钥，禁用重定向与浏览器凭证', async () => {
    const service = { ...local, baseUrl: 'https://example.org/prefix/v1///', apiKey: ' example-key ' }
    request.mockResolvedValueOnce(chat('["你好"]'))
    await translateLines(['hello'], 'zh', service, controller.signal, progress)
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('https://example.org/prefix/v1/chat/completions')
    expect(options).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer example-key', 'Content-Type': 'application/json' },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    expect(options?.body).not.toContain(service.apiKey.trim())
  })

  it.each([401, 403, 429, 500])('HTTP %d 不向用户回显服务端的正文', async (status) => {
    request.mockResolvedValueOnce(new Response('untrusted data', { status }))
    await expect(translateLines(['hello'], 'zh', local, controller.signal, progress)).rejects.toThrow(
      /认证失败|额度不足|HTTP 500/,
    )
    expect(progress.mock.calls).toEqual([[0, 1]])
  })

  it('本地化网络故障并保留主动取消原因', async () => {
    setLanguage('en')
    request.mockRejectedValueOnce(new Error('raw network data'))
    await expect(synthesizeLines(['x'], local, controller.signal, progress)).rejects.toThrow('CORS')
    controller.abort(new Error('cancelled'))
    await expect(translateLines(['hello'], 'zh', local, controller.signal, progress)).rejects.toThrow(
      'cancelled',
    )
    expect(request).toHaveBeenCalledTimes(1)
  })
})

describe('翻译', () => {
  it('保留顺序和多行字幕，分批请求，兼容带 Markdown 围栏的 JSON', async () => {
    const lines = Array.from({ length: 21 }, (_, i) => 'A\n' + i)
    const translations = lines.map((line) => line.replace('A', '甲'))
    request.mockResolvedValueOnce(chat(JSON.stringify({ translations: translations.slice(0, 20) })))
    request.mockResolvedValueOnce(chat('```json\n' + JSON.stringify(translations.slice(20)) + '\n```'))
    await expect(translateLines(lines, '中文', local, controller.signal, progress)).resolves.toEqual(
      translations,
    )
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('http://localhost:8000/v1/chat/completions')
    expect(options?.headers).not.toHaveProperty('Authorization')
    const body = JSON.parse(String(options?.body))
    expect(body.model).toBe(local.model)
    expect(body.messages[1].role).toBe('user')
    expect(JSON.parse(body.messages[1].content)).toEqual({ target: '中文', lines: lines.slice(0, 20) })
    expect(progress.mock.calls).toEqual([
      [0, 21],
      [20, 21],
      [21, 21],
    ])
  })

  it('长字幕单独翻译，取消后不再请求下一批', async () => {
    request.mockResolvedValueOnce(chat('["ok"]'))
    progress.mockImplementation((done) => {
      if (done === 1) controller.abort()
    })
    await expect(
      translateLines(['a'.repeat(2200), 'b'], 'en', local, controller.signal, progress),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each(['{}', '["one"]', '["one",""]', '["one",2]', 'no JSON'])(
    '响应 %s 无法与字幕一一对应就整批拒绝',
    async (content) => {
      request.mockResolvedValueOnce(chat(content))
      await expect(translateLines(['a', 'b'], 'zh', local, controller.signal, progress)).rejects.toThrow(
        '译文格式',
      )
      expect(progress.mock.calls).toEqual([[0, 2]])
    },
  )
})

describe('配音', () => {
  it('按照字幕顺序逐条请求 WAV，保留原始音频并补全媒体类型', async () => {
    request.mockResolvedValueOnce(speak(10)).mockResolvedValueOnce(speak(20))
    const files = await synthesizeLines(['A', 'B'], local, controller.signal, progress)
    expect(files.map((file) => [file.type, file.size])).toEqual([
      ['audio/wav', 64],
      ['audio/wav', 84],
    ])
    expect(progress.mock.calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
    for (const [index, [url, options]] of request.mock.calls.entries()) {
      expect(url).toBe('http://localhost:8000/v1/audio/speech')
      expect(JSON.parse(String(options?.body))).toEqual({
        input: ['A', 'B'][index],
        voice: local.voice,
        model: local.model,
        response_format: 'wav',
      })
    }
  })

  it('服务返回非音频内容时停止，不发送后续字幕', async () => {
    request.mockResolvedValueOnce(Response.json({ error: 'not audio' }))
    await expect(synthesizeLines(['a', 'b'], local, controller.signal, progress)).rejects.toThrow('WAV')
    expect(request).toHaveBeenCalledTimes(1)
    expect(progress.mock.calls).toEqual([[0, 2]])
  })

  it('取消进行中的请求，停止进度与后续合成', async () => {
    request.mockImplementationOnce(async (_, options) => {
      controller.abort()
      expect(options?.signal?.aborted).toBe(true)
      return speak()
    })
    await expect(synthesizeLines(['a', 'b'], local, controller.signal, progress)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(request).toHaveBeenCalledTimes(1)
    expect(progress.mock.calls).toEqual([[0, 2]])
  })
})
