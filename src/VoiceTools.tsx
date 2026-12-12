import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, Languages, MicVocal, ArrowLeft } from 'lucide-react'
import { t } from './i18n'
import { commit, current, selected, seek, tell, update, useEditor } from './editor'
import { duration, end, timecode, workRange, type Asset } from './model'
import { type Line } from './scriptTiming'
import { transcribeLocal, modelSize } from './localAsr'
import { translateLines, synthesizeLines, type ServiceSettings } from './languageService'
import { hasProjectAudio } from './webcodecs'
import { importFile } from './media'
import { fitSpeech, speechLines, speechSamples, textResult, voiceResult } from './voiceTracks'
import { Modal, Select } from './ui'
import './voice-tools.css'

const tools = {
  listen: { icon: AudioLines, name: () => t('本地听写', 'Transcribe') },
  translate: { icon: Languages, name: () => t('字幕翻译', 'Translate') },
  voice: { icon: MicVocal, name: () => t('自动配音', 'Dub') },
}
type Task = keyof typeof tools
const languages = () => [
  ['zh', t('简体中文', 'Simplified Chinese')],
  ['en', t('英语', 'English')],
  ['ja', t('日语', 'Japanese')],
  ['ko', t('韩语', 'Korean')],
  ['fr', t('法语', 'French')],
  ['de', t('德语', 'German')],
  ['es', t('西班牙语', 'Spanish')],
  ['it', t('意大利语', 'Italian')],
  ['ru', t('俄语', 'Russian')],
  ['pt', t('葡萄牙语', 'Portuguese')],
]

function VoiceDialog({ task, close }: { task: Task; close: () => void }) {
  const [initial] = useState(current)
  const project = initial.project
  const clip = selected(initial)
  const region = workRange(project)
  const source = project.assets.find((a) => a.id === clip?.asset && a.kind !== 'image')
  const tracks = project.tracks.filter(
    (lane) => lane.kind === 'text' && project.clips.some((c) => c.track === lane.id && c.text.trim()),
  )
  const listening = task === 'listen'
  const translating = task === 'translate'
  const [scope, setScope] = useState(region ? 'range' : source ? 'clip' : 'all')
  const [trackId, setTrackId] = useState(
    tracks.find((lane) => lane.id === clip?.track)?.id ?? tracks[0]?.id,
  )
  const [language, setLanguage] = useState(listening ? 'auto' : t('en', 'zh'))
  const [settings, setSettings] = useState<ServiceSettings>({
    baseUrl: translating ? 'http://127.0.0.1:11434/v1' : 'http://127.0.0.1:8880/v1',
    model: translating ? 'qwen2.5:7b' : 'kokoro',
    voice: t('zf_xiaobei', 'af_heart'),
    apiKey: '',
  })
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [review, setReview] = useState<Line[]>([])
  const [preview, setPreview] = useState(0)
  const job = useRef<AbortController | null>(null)
  const audio = useRef<Asset[]>([])
  const range =
    scope === 'range' && region
      ? region
      : scope === 'clip' && clip
        ? { start: clip.start, end: end(clip) }
        : { start: 0, end: duration(project) }
  const rows = project.clips
    .filter((c) => c.track === trackId && c.text.trim())
    .sort((a, b) => a.start - b.start)
  const target = languages().find(([value]) => value === language)?.[1] ?? ''
  const canRun = listening
    ? hasProjectAudio(scope === 'clip' && clip ? { ...project, clips: [clip] } : project, range)
    : !!rows.length &&
      !!settings.model.trim() &&
      !!settings.baseUrl.trim() &&
      (translating || !!settings.voice.trim())
  const ready = !!review.length
  const lines = ready ? review : listening ? [] : rows
  const voice = audio.current[preview]
  const Icon = tools[task].icon

  function discard() {
    job.current?.abort()
    job.current = null
    for (const asset of audio.current) URL.revokeObjectURL(asset.src)
    audio.current = []
  }
  useEffect(() => discard, [])
  function cancel() {
    discard()
    close()
  }
  function back() {
    discard()
    setError('')
    setReview([])
    setPreview(0)
    setPending('')
  }
  function field(key: keyof ServiceSettings, label: string) {
    return (
      <label>
        {label}
        <input
          type={key === 'apiKey' ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          value={settings[key]}
          onChange={(e) =>
            setSettings({
              ...settings,
              [key]: e.target.value,
              ...(key === 'baseUrl' ? { apiKey: '' } : {}),
            })
          }
        />
      </label>
    )
  }
  async function run() {
    if (job.current || !canRun) return
    const ctrl = new AbortController()
    const { signal } = ctrl
    job.current = ctrl
    setError('')
    setPending(t('正在准备…', 'Preparing…'))
    const report = (done: number, total: number) => {
      if (!signal.aborted) setPending(tools[task].name() + ' · ' + done + ' / ' + total)
    }
    try {
      if (listening) {
        const pcm = await speechSamples(project, range, scope === 'clip' ? clip?.id : undefined, signal)
        const segments = await transcribeLocal(pcm, language, signal, setPending)
        signal.throwIfAborted()
        const cues = speechLines(segments, range)
        if (!cues.length) throw new Error(t('没有识别到语音。', 'No speech detected.'))
        setReview(cues)
      } else if (translating) {
        const texts = await translateLines(
          rows.map((c) => c.text),
          target,
          settings,
          signal,
          report,
        )
        signal.throwIfAborted()
        setReview(rows.map(({ start, length }, i) => ({ start, length, text: texts[i] })))
      } else {
        const blobs = await synthesizeLines(
          rows.map((c) => c.text),
          settings,
          signal,
          report,
        )
        for (const [i, blob] of blobs.entries()) {
          signal.throwIfAborted()
          setPending(t('正在检查配音', 'Checking recordings') + ' · ' + (i + 1) + ' / ' + blobs.length)
          const asset = await importFile(
            new File([blob], t('配音', 'Dub') + '-' + (i + 1) + '.wav', { type: blob.type }),
          )
          if (signal.aborted || asset.kind !== 'audio') {
            URL.revokeObjectURL(asset.src)
            throw new Error(t('请检查配音文件格式。', 'Check the speech file format.'))
          }
          audio.current.push(asset)
        }
        fitSpeech(
          rows,
          audio.current.map((a) => a.duration),
        )
        setReview(rows)
      }
    } catch (e) {
      if (!signal.aborted) {
        back()
        setError(
          e instanceof Error
            ? e.message
            : t('处理失败，请重试。', 'Processing failed. Please try again.'),
        )
      }
    } finally {
      if (job.current === ctrl) {
        job.current = null
        setPending('')
      }
    }
  }
  function apply() {
    if (current().project !== project || current().exporting || current().busy) {
      setError(t('项目已改变，请关闭并重试。', 'The project changed. Close and try again.'))
      return
    }
    const result =
      task === 'voice'
        ? voiceResult(project, review, audio.current)
        : textResult(project, review, translating ? target : tools.listen.name())
    const { first, ...changes } = result
    commit(changes, first.id)
    audio.current = []
    update({ group: [] })
    seek(first.start)
    tell(
      task === 'voice'
        ? t('已添加配音轨，原声保留。', 'Voice track added. Original audio kept.')
        : t('已添加新字幕轨道', 'Added a new caption track.'),
    )
    close()
  }
  return (
    <Modal title={tools[task].name()} close={cancel}>
      <div className="voice-dialog">
        {!ready && (
          <fieldset disabled={!!pending}>
            <div className="voice-fields">
              <div>
                <span>{listening ? t('声音来源', 'Audio source') : t('文字轨道', 'Caption track')}</span>
                {listening ? (
                  <Select
                    aria-label={t('声音来源', 'Audio source')}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                  >
                    {source && (
                      <option value="clip">
                        {t('所选片段', 'Selected clip')} · {source.name}
                      </option>
                    )}
                    {region && <option value="range">{t('入点至出点', 'In to out')}</option>}
                    <option value="all">{t('全片混音', 'Entire mix')}</option>
                  </Select>
                ) : (
                  <Select
                    aria-label={t('文字轨道', 'Caption track')}
                    value={trackId ?? ''}
                    onChange={(e) => setTrackId(e.target.value)}
                  >
                    {!tracks.length && (
                      <option value="">{t('请先添加字幕', 'Add captions first')}</option>
                    )}
                    {tracks.map((lane, i) => (
                      <option key={lane.id} value={lane.id}>
                        {i + 1} ·{' '}
                        {lane.name ||
                          project.clips
                            .find((c) => c.track === lane.id && c.text.trim())
                            ?.text.slice(0, 32)}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              {task === 'voice' ? (
                field('voice', t('音色名称', 'Voice name'))
              ) : (
                <div>
                  <span>
                    {listening ? t('原声语言', 'Spoken language') : t('翻译为', 'Translate to')}
                  </span>
                  <Select
                    aria-label={
                      listening ? t('原声语言', 'Spoken language') : t('翻译为', 'Translate to')
                    }
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                  >
                    {listening && <option value="auto">{t('自动识别', 'Auto detect')}</option>}
                    {languages().map(([code, name]) => (
                      <option key={code} value={code}>
                        {listening && code === 'zh' ? t('中文', 'Chinese') : name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
            {listening ? (
              <>
                <div className="voice-scope">
                  <AudioLines />
                  {timecode(range.start)} – {timecode(range.end)}
                  <span>Whisper Tiny</span>
                </div>
                <p>
                  {canRun
                    ? t(
                        '首次使用需下载约 ' + modelSize + ' 的模型和 22 MB 运行组件。声音仅在本机处理。',
                        'First use downloads the ' +
                          modelSize +
                          ' model and a 22 MB runtime. Audio stays on this device.',
                      )
                    : t(
                        '请先添加有声片段，并确保源轨道已显示且未静音。',
                        'Add audio and check that its track is visible and unmuted.',
                      )}
                </p>
              </>
            ) : (
              <>
                {field('baseUrl', t('服务地址（兼容 OpenAI）', 'Service URL (OpenAI-compatible)'))}
                <div className="voice-fields">
                  {field('model', t('模型名称', 'Model name'))}
                  {field(
                    'apiKey',
                    t('API 密钥（可选，关闭后清除）', 'API key (optional, cleared on close)'),
                  )}
                </div>
                <p>
                  {t(
                    '需先启动本地服务或填写可信服务的地址。开始后仅发送下方字幕和请求参数，不上传原音视频。外部服务可能收费。',
                    'Start a local service or enter a trusted endpoint. Only the captions below and request settings are sent. External services may charge fees.',
                  )}
                </p>
              </>
            )}
          </fieldset>
        )}
        {!!lines.length && (
          <>
            <div className="voice-summary">
              {ready
                ? task === 'voice'
                  ? t('逐句试听', 'Preview each recording')
                  : t('校对字幕', 'Review captions')
                : t('待发送字幕', 'Captions to send')}{' '}
              · {lines.length}
            </div>
            <div className="voice-rows">
              {lines.map((line, i) => (
                <div key={i}>
                  <span>{timecode(line.start)}</span>
                  {ready && task !== 'voice' ? (
                    <div>
                      {translating && <small>{rows[i].text}</small>}
                      <textarea
                        rows={2}
                        aria-label={t('字幕 ', 'Caption ') + (i + 1)}
                        value={line.text}
                        onChange={(e) =>
                          setReview(
                            review.map((item, j) =>
                              i === j ? { ...item, text: e.target.value } : item,
                            ),
                          )
                        }
                      />
                    </div>
                  ) : task === 'voice' && ready ? (
                    <button aria-pressed={preview === i} onClick={() => setPreview(i)}>
                      {line.text}
                    </button>
                  ) : (
                    <span>{line.text}</span>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {voice && ready && (
          <>
            <audio controls preload="metadata" src={voice.src} />
            <p>
              {t(
                '试听为原速。添加后逐句对齐，超时会加速。原声保留，请按需静音。发布时请注明使用了 AI 配音。',
                'Preview plays at original speed. Long lines speed up to fit. Mute the original track if needed. Disclose the AI voice when sharing.',
              )}
            </p>
          </>
        )}
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <footer>
          {pending ? (
            <>
              <span role="status">{pending}</span>
              <button className="secondary" onClick={back}>
                {t('停止', 'Stop')}
              </button>
            </>
          ) : ready ? (
            <>
              <button className="secondary" onClick={back}>
                <ArrowLeft />
                {t('返回', 'Back')}
              </button>
              <button
                className="primary"
                disabled={review.some((line) => !line.text.trim())}
                onClick={apply}
              >
                {voice ? t('添加配音轨', 'Add voice track') : t('添加字幕轨', 'Add caption track')}
              </button>
            </>
          ) : (
            <>
              <button className="secondary" onClick={cancel}>
                {t('取消', 'Cancel')}
              </button>
              <button className="primary" disabled={!canRun} onClick={run}>
                <Icon />
                {listening
                  ? t('开始听写', 'Transcribe')
                  : translating
                    ? t('发送并翻译', 'Send and translate')
                    : t('发送并配音', 'Send and dub')}
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  )
}

export function VoiceTools() {
  const [task, setTask] = useState<Task>()
  const disabled = useEditor((s) => s.busy || s.exporting)
  return (
    <div className="voice-launch">
      {(Object.keys(tools) as Task[]).map((key) => {
        const { icon: Icon, name } = tools[key]
        return (
          <button
            key={key}
            disabled={disabled}
            onClick={() => {
              update({ playing: false })
              setTask(key)
            }}
          >
            <Icon />
            {name()}
          </button>
        )
      })}
      {task && createPortal(<VoiceDialog task={task} close={() => setTask(undefined)} />, document.body)}
    </div>
  )
}
