import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { AudioLines, Download, LoaderCircle, Mic, Split, Square, X } from 'lucide-react'
import { commit, current, locked, seek, tell, update, useEditor } from './editor'
import { duration, timecode, type Clip } from './model'
import { importFile } from './media'
import { pause, playPause } from './player'
import { audioInsert, decodeSound, peakVolume, renderSound, wavFile } from './audio'
import './audio.css'

type Task = 'detach' | 'wav' | 'normalize'

async function processAudio(task: Task, id: string) {
  const { project, busy, exporting } = current()
  const original = project.clips.find((c) => c.id === id)
  const asset = project.assets.find((a) => a.id === original?.asset)
  if (!original || !asset || busy || exporting || locked(project, original)) return
  const name = asset.name.replace(/\.[^./]+$/, '')
  const verify = () => {
    const p = current().project
    if (p.id !== project.id || !p.clips.includes(original) || locked(p, original)) {
      throw new Error(
        t('处理期间片段有改动，请重新操作', 'The clip changed during processing. Try again.'),
      )
    }
    return p
  }
  update({ busy: true })
  pause()
  try {
    const source = await decodeSound(asset)
    if (task === 'wav') {
      const output = await renderSound(source, original)
      const file = wavFile(output, name + t('-片段', '-clip'))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = file.name
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } else if (task === 'normalize') {
      const volume = peakVolume(source, original)
      const high = Math.max(0, ...(original.keyframes ?? []).map((k) => k.volume))
      const keyframes = original.keyframes?.map((k) => ({
        ...k,
        volume: high ? Math.round((k.volume * volume) / high) : volume,
      }))
      commit({
        clips: verify().clips.map((c) => (c.id === id ? { ...original, volume, keyframes } : c)),
      })
      tell(
        t('音量已调整至 ', 'Volume set to ') +
          volume +
          '%' +
          (volume === 200 ? t('，已达增益上限', ' (maximum gain)') : ''),
      )
    } else {
      verify()
      const file = wavFile(
        source,
        name + t('-原声', '-audio'),
        Math.max(source.length, Math.ceil(asset.duration * source.sampleRate)),
      )
      const audio = await importFile(file)
      try {
        const { changes, clip } = audioInsert(verify(), audio, original.start, original)
        commit(changes, clip.id)
        tell(t('已分离原声，视频片段已静音', 'Audio detached and video muted'))
      } catch (error) {
        URL.revokeObjectURL(audio.src)
        throw error
      }
    }
  } catch (e) {
    tell(
      e instanceof Error
        ? e.message
        : t('音频处理失败，请检查源文件', 'Could not process audio. Check the source file.'),
    )
  } finally {
    update({ busy: false })
  }
}

export function AudioActions({ c }: { c: Clip }) {
  const busy = useEditor((s) => s.busy || s.exporting)
  const isVideo = useEditor((s) => s.project.assets.find((a) => a.id === c.asset)?.kind === 'video')
  const [task, setTask] = useState<Task>()
  async function run(next: Task) {
    setTask(next)
    try {
      await processAudio(next, c.id)
    } finally {
      setTask(undefined)
    }
  }
  return (
    <section className="audio-actions">
      {isVideo && (
        <button
          disabled={busy}
          onClick={() => run('detach')}
          title={t(
            '将原声添加到独立音轨并静音视频',
            'Move audio to a separate track and mute the video',
          )}
        >
          {task === 'detach' ? <LoaderCircle className="spin" /> : <Split />}
          {t('分离音频', 'Detach')}
        </button>
      )}
      <button
        disabled={busy}
        onClick={() => run('normalize')}
        title={t(
          '将所选范围的原声峰值调至 −1 dB，最高 200%',
          'Normalize the selected audio to −1 dB peak, up to 200% gain',
        )}
      >
        {task === 'normalize' ? <LoaderCircle className="spin" /> : <AudioLines />}
        {t('峰值标准化', 'Normalize')}
      </button>
      <button
        disabled={busy}
        onClick={() => run('wav')}
        title={t(
          '保存所选片段的声音，包含音量、变速与淡入淡出',
          'Save the clip audio with volume, speed and fades applied',
        )}
      >
        {task === 'wav' ? <LoaderCircle className="spin" /> : <Download />}
        {t('导出 WAV', 'Export WAV')}
      </button>
    </section>
  )
}

function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError')
      return t(
        '未获得麦克风权限，请在浏览器站点设置中允许使用麦克风',
        'Allow microphone access in your browser’s site settings',
      )
    if (error.name === 'NotFoundError')
      return t('未找到麦克风，请连接设备后重试', 'No microphone found. Connect one and try again.')
    if (error.name === 'NotReadableError')
      return t(
        '无法使用麦克风，请检查是否被其他程序占用',
        'Microphone unavailable. Check whether another app is using it.',
      )
  }
  return t(
    '录音失败，请检查麦克风和浏览器录音支持',
    'Recording failed. Check the microphone and browser recording support.',
  )
}

type Session = {
  recorder?: MediaRecorder
  stream?: MediaStream
  time: number
  muted: boolean
  project: string
  timer?: number
  released?: boolean
}

export function AudioTools() {
  const busy = useEditor((s) => s.busy || s.exporting)
  const active = useRef<Session | null>(null)
  const controls = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'idle' | 'request' | 'record' | 'save'>('idle')
  const [seconds, setSeconds] = useState(0)

  function release(job: Session) {
    if (job.released) return
    job.released = true
    window.clearInterval(job.timer)
    if (job.recorder?.state === 'recording') job.recorder.stop()
    job.stream?.getTracks().forEach((track) => track.stop())
    if (current().project.id === job.project) seek(job.time)
    update({ muted: job.muted })
  }

  function finish(job: Session) {
    if (active.current !== job) return
    active.current = null
    release(job)
    update({ busy: false })
    setPhase('idle')
  }
  const inUse = phase !== 'idle'
  useEffect(() => {
    if (!inUse) return
    const el = controls.current!
    function leave() {
      const job = active.current
      if (!job) return
      if (!job.recorder) finish(job)
      else release(job)
    }
    // Save the take and release the microphone if the user leaves the recording panel.
    const onBackground = () => {
      if (document.hidden) leave()
    }
    const observer = new ResizeObserver(() => {
      if (!el.getClientRects().length) leave()
    })
    observer.observe(el)
    document.addEventListener('visibilitychange', onBackground)
    return () => {
      document.removeEventListener('visibilitychange', onBackground)
      observer.disconnect()
      leave()
    }
  }, [inUse])

  async function record() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return tell(
        t(
          '无法使用麦克风，请通过 HTTPS 或本机地址打开并使用支持录音的浏览器',
          'To use a microphone, open FloeCut over HTTPS or localhost in a browser that supports recording.',
        ),
      )
    }
    const { project, time, muted, busy, exporting } = current()
    if (busy || exporting) return
    const job: Session = { time, muted, project: project.id }
    active.current = job
    pause()
    update({ busy: true })
    setSeconds(0)
    setPhase('request')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (active.current !== job) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      job.stream = stream
      const recorder = (job.recorder = new MediaRecorder(stream))
      const parts: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data)
      }
      recorder.onerror = () => {
        if (active.current === job) {
          finish(job)
          tell(t('录音中断，请检查麦克风', 'Recording interrupted. Check the microphone.'))
        }
      }
      recorder.onstop = async () => {
        if (active.current !== job) return
        release(job)
        setPhase('save')
        try {
          if (!parts.length) throw new Error(t('未录到声音', 'No audio recorded'))
          const type = parts[0].type || recorder.mimeType || 'audio/webm'
          const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
          const name = t('旁白 ', 'Voiceover ') + timecode(time).replaceAll(':', '-') + '.' + extension
          const audio = await importFile(new File(parts, name, { type }))
          if (active.current !== job || current().project.id !== job.project || audio.kind !== 'audio') {
            URL.revokeObjectURL(audio.src)
            if (active.current === job) tell(t('无法添加这段录音', 'Could not add the recording'))
            return
          }
          const { changes, clip } = audioInsert(current().project, audio, time)
          commit(changes, clip.id)
          tell(t('已在录音起点添加旁白', 'Voiceover added at the recording start'))
        } catch {
          if (active.current === job)
            tell(
              t(
                '录音过短或格式无法读取，请重新录制',
                'Recording too short or unreadable. Record it again.',
              ),
            )
        } finally {
          finish(job)
        }
      }
      seek(time)
      update({ muted: true })
      recorder.start()
      const start = performance.now()
      job.timer = window.setInterval(() => setSeconds((performance.now() - start) / 1000), 100)
      setPhase('record')
      if (duration(project) > time + 0.01) await playPause()
    } catch (e) {
      if (active.current === job) {
        finish(job)
        tell(microphoneError(e))
      }
    }
  }
  if (phase === 'idle')
    return (
      <button
        className="voice-start"
        disabled={busy}
        onClick={record}
        title={t('从播放头录制，录音时静音预览', 'Record from the playhead with preview audio muted')}
      >
        <Mic />
        {t('录制旁白', 'Voiceover')}
      </button>
    )
  return (
    <div ref={controls} className="voice-session">
      {phase === 'record' ? (
        <>
          <span>
            <Mic />
            {timecode(seconds, false)}
          </span>
          <button onClick={() => active.current?.recorder?.stop()}>
            <Square fill="currentColor" />
            {t('停止录音', 'Stop recording')}
          </button>
        </>
      ) : (
        <span>
          <LoaderCircle className="spin" />
          {phase === 'request'
            ? t('等待麦克风授权', 'Waiting for microphone access')
            : t('正在保存旁白', 'Saving voiceover')}
        </span>
      )}
      <button
        title={t('取消录音', 'Cancel recording')}
        aria-label={t('取消录音', 'Cancel recording')}
        onClick={() => {
          if (active.current) finish(active.current)
        }}
      >
        <X />
      </button>
    </div>
  )
}
