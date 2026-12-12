import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, MonitorDot, Square, X } from 'lucide-react'
import { addMedia, commit, current, tell, update, useEditor } from './editor'
import { importFile } from './media'
import { timecode } from './model'
import { pause } from './player'
import { triggerDownload } from './download'
import './screen.css'

type Capture = {
  projectId: string
  recorder?: MediaRecorder
  stream?: MediaStream
  timer?: number
}

function release(c: Capture) {
  window.clearInterval(c.timer)
  if (c.recorder?.state === 'recording') c.recorder.stop()
  c.stream?.getTracks().forEach((t) => t.stop())
}

function screenError(e: unknown) {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError' || e.name === 'AbortError')
      return t(
        '已取消录屏或未获得屏幕共享权限',
        'Recording canceled or screen sharing permission denied',
      )
    if (e.name === 'NotReadableError')
      return t(
        '无法读取共享画面，请检查系统录屏权限',
        'Cannot capture the screen. Check your system’s recording permissions.',
      )
    if (e.name === 'NotFoundError')
      return t('未找到可共享的屏幕或窗口', 'No screen or window available to share')
  }
  return t(
    '无法开始录屏，请检查浏览器录制支持和共享权限',
    'Cannot start recording. Check browser support and screen sharing permissions.',
  )
}

async function addRecording(file: File, projectId: string) {
  try {
    const asset = await importFile(file)
    const p = current().project
    if (p.id !== projectId || asset.kind !== 'video') {
      URL.revokeObjectURL(asset.src)
      throw new Error()
    }
    if (!p.clips.length && p.tracks.some((t) => t.kind === 'visual' && !t.locked)) {
      addMedia(asset)
      tell(t('录屏已添加到时间线', 'Screen recording added to timeline'))
    } else {
      commit({ assets: [asset, ...p.assets] })
      tell(t('录屏已保存到媒体库', 'Screen recording saved to library'))
    }
  } catch {
    // Keep the recording available even when the browser cannot decode its own output.
    const href = URL.createObjectURL(file)
    triggerDownload(href, file.name)
    window.setTimeout(() => URL.revokeObjectURL(href), 30000)
    tell(
      t(
        '录屏无法加入当前项目，已尝试下载原文件',
        'Could not add the recording to this project. Check your downloads for the original file.',
      ),
    )
  }
}

export function ScreenRecorder() {
  const busy = useEditor((s) => s.busy || s.exporting)
  const [phase, setPhase] = useState<'idle' | 'pending' | 'recording' | 'saving'>('idle')
  const [seconds, setSeconds] = useState(0)
  const active = useRef<Capture | null>(null)
  const controls = useRef<HTMLDivElement>(null)

  function finish(c: Capture) {
    if (active.current !== c) return
    active.current = null
    release(c)
    setPhase('idle')
    update({ busy: false })
  }

  const inUse = phase !== 'idle'
  useEffect(() => {
    if (!inUse) return
    const panel = controls.current!
    function leave() {
      const c = active.current
      if (!c) return
      if (c.recorder) release(c)
      else finish(c)
    }
    // A shared window can stay in front. Only stop when the recording panel closes.
    const observer = new ResizeObserver(() => {
      if (!panel.getClientRects().length) leave()
    })
    observer.observe(panel)
    window.addEventListener('pagehide', leave)
    return () => {
      observer.disconnect()
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [inUse])

  async function start() {
    if (current().busy || current().exporting) return
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      return tell(
        t(
          '当前浏览器无法录屏，请通过 HTTPS 或本机地址使用支持屏幕共享的桌面浏览器',
          'For screen recording, open FloeCut over HTTPS or localhost in a desktop browser that supports screen sharing.',
        ),
      )
    }
    const capture: Capture = { projectId: current().project.id }
    active.current = capture
    pause()
    setPhase('pending')
    setSeconds(0)
    update({ busy: true })
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      if (active.current !== capture) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      capture.stream = stream
      const video = stream.getVideoTracks()[0]
      if (!video || video.readyState !== 'live') throw new DOMException('', 'NotReadableError')
      const recorder = new MediaRecorder(stream)
      capture.recorder = recorder
      const parts: Blob[] = []
      video.onended = () => release(capture)
      recorder.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data)
      }
      recorder.onerror = () => {
        if (active.current === capture) {
          finish(capture)
          tell(
            t(
              '录屏中断，请检查系统资源后重试',
              'Recording interrupted. Check system resources and try again.',
            ),
          )
        }
      }
      recorder.onstop = async () => {
        if (active.current !== capture) return
        release(capture)
        setPhase('saving')
        try {
          if (!parts.length)
            return tell(t('录屏过短，未录到有效画面', 'Recording too short to capture any frames'))
          const type = parts[0].type || recorder.mimeType || 'video/webm'
          const stamp = new Date().toTimeString().slice(0, 8).replaceAll(':', '-')
          const name =
            t('录屏 ', 'Screen recording ') + stamp + (type.includes('mp4') ? '.mp4' : '.webm')
          await addRecording(new File(parts, name, { type }), capture.projectId)
        } finally {
          finish(capture)
        }
      }
      recorder.start(1000)
      setPhase('recording')
      const startTime = performance.now()
      capture.timer = window.setInterval(
        () => setSeconds(Math.floor((performance.now() - startTime) / 1000)),
        200,
      )
      tell(
        stream.getAudioTracks().length
          ? t('正在录制画面和共享音频', 'Recording screen and shared audio')
          : t(
              '正在录制画面，当前共享源未提供音频',
              'Recording screen only. This source has no shared audio.',
            ),
      )
    } catch (e) {
      if (active.current === capture) {
        finish(capture)
        tell(screenError(e))
      }
    }
  }

  if (!inUse)
    return (
      <button
        className="screen-start"
        onClick={start}
        disabled={busy}
        aria-label={t('录屏', 'Record screen')}
        title={t('选择屏幕、窗口或浏览器标签页', 'Choose a screen, window or browser tab')}
      >
        <MonitorDot />
        {t('录屏', 'Record')}
      </button>
    )
  return (
    <div className="screen-session" ref={controls}>
      {phase === 'recording' ? (
        <>
          <span>
            <i />
            {timecode(seconds, false)}
          </span>
          <button
            className="screen-stop"
            aria-label={t('停止录屏', 'Stop screen recording')}
            onClick={() => {
              if (active.current) release(active.current)
            }}
          >
            <Square fill="currentColor" />
            {t('停止', 'Stop')}
          </button>
        </>
      ) : (
        <span>
          <LoaderCircle className="spin" />
          {phase === 'pending'
            ? t('选择共享画面', 'Choose screen')
            : t('正在保存录屏', 'Saving recording')}
        </span>
      )}
      {phase !== 'saving' && (
        <button
          className="screen-discard"
          aria-label={t('放弃录屏', 'Discard screen recording')}
          onClick={() => {
            if (active.current) finish(active.current)
            tell(t('已放弃本次录屏', 'Screen recording discarded'))
          }}
        >
          <X />
          {t('放弃', 'Discard')}
        </button>
      )}
    </div>
  )
}
