import { t } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText, Play } from 'lucide-react'
import { decodeSound } from './audio'
import { commit, current, seek, selected, tell, update, useEditor } from './editor'
import { duration, end, frame, timecode, workRange } from './model'
import { playPause } from './player'
import { envelope } from './roughAudio'
import {
  captionTrack,
  manualTiming,
  sentences,
  spokenSpans,
  timeScript,
  type Span,
} from './scriptTiming'
import { Modal, Select } from './ui'
import './script-captions.css'

function ScriptEditor({ close }: { close: () => void }) {
  const [initial] = useState(current)
  const p = initial.project
  const clip = selected(initial)
  const source = p.assets.find((a) => a.id === clip?.asset && a.kind !== 'image')
  const region = workRange(p)
  const [scope, setScope] = useState(region ? 'range' : source ? 'clip' : 'all')
  const range =
    scope === 'range' && region
      ? region
      : scope === 'clip' && clip
        ? { start: clip.start, end: end(clip) }
        : { start: 0, end: duration(p) }
  const from = Math.max(clip?.start ?? 0, range.start)
  const to = Math.min(clip ? end(clip) : 0, range.end)
  const canAnalyze = source && clip && to - from >= 1 / 30
  const [script, setScript] = useState('')
  const [automatic, setAutomatic] = useState(true)
  const [mode, setMode] = useState('weight')
  const [taps, setTaps] = useState<number[]>([])
  const [speaking, setSpeaking] = useState<Span[]>([])
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const playing = useEditor((s) => s.playing)
  const audition = useRef(false)
  const lines = useMemo(() => sentences(script, automatic), [script, automatic])
  const manual = mode === 'tap'
  const voice = mode === 'voice'
  const cues = manual
    ? manualTiming(lines, range, taps)
    : timeScript(lines, voice ? speaking : [range], mode === 'equal')
  const needsTaps = manual && lines.length > taps.length + 1
  const tooFast = lines.length > (range.end - range.start) * 30 + 1e-6
  function reset() {
    setTaps([])
    setError('')
  }
  function stop() {
    audition.current = false
    update({ playing: false, loop: initial.loop })
  }
  useEffect(() => {
    const unsub = useEditor.subscribe((s) => {
      if (audition.current && s.time >= range.end) stop()
    })
    return () => {
      unsub()
      stop()
    }
  }, [range.end])
  async function analyze() {
    if (!canAnalyze) return
    setError('')
    setWorking(true)
    try {
      const pcm = await decodeSound(source)
      const signal = envelope(pcm, {
        ...clip,
        offset: clip.offset + (from - clip.start) * clip.rate,
        length: to - from,
      })
      const spans = spokenSpans(signal, from)
      setSpeaking(spans)
      if (!spans.length)
        setError(
          t('没有检测到有效声音，可改用按字数分配。', 'No speech detected. Try timing by text length.'),
        )
    } catch (e) {
      setError(e instanceof Error ? e.message : t('读取声音失败', 'Could not read audio.'))
    } finally {
      setWorking(false)
    }
  }
  async function start() {
    reset()
    seek(range.start)
    update({ loop: false })
    audition.current = true
    await playPause()
    if (!audition.current || !current().playing) {
      if (audition.current)
        setError(
          t(
            '无法开始播放，请检查浏览器声音设置。',
            'Playback failed. Check your browser audio settings.',
          ),
        )
      stop()
    }
  }
  function tap() {
    if (!current().playing || !needsTaps) return
    const at = frame(current().time)
    if (
      at - (taps.at(-1) ?? range.start) < 1 / 30 - 1e-6 ||
      range.end - at < (lines.length - taps.length - 1) / 30 - 1e-6
    )
      return
    const next = [...taps, at]
    setTaps(next)
    if (next.length === lines.length - 1) stop()
  }
  useEffect(() => {
    if (!playing || !manual) return
    function key(e: KeyboardEvent) {
      if (e.key !== ' ') return
      e.preventDefault()
      if (!e.repeat) tap()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function cancel() {
    stop()
    seek(initial.time)
    close()
  }
  function apply() {
    if (!cues.length || current().project !== p) return
    const { tracks, clips, first } = captionTrack(p, cues)
    stop()
    commit({ tracks, clips }, first.id)
    seek(first.start)
    tell(
      t(`已在新文字轨道生成 ${cues.length} 条字幕`, `Added captions to a new track (${cues.length}).`),
    )
    close()
  }
  return (
    <Modal title={t('文稿配字幕', 'Script to captions')} close={cancel}>
      <div className="script-maker">
        <textarea
          autoFocus
          aria-label={t('字幕文稿', 'Caption script')}
          disabled={playing}
          value={script}
          placeholder={t(
            '粘贴已有文稿，或一行写一句字幕。\n例如，今天我们沿着海岸线出发。',
            'Paste a script or enter one caption per line.\nToday we set off along the coast.',
          )}
          onChange={(e) => {
            setScript(e.target.value)
            reset()
          }}
        />
        <div className="script-options">
          <Select
            aria-label={t('断句方式', 'Line breaks')}
            value={automatic ? 'auto' : 'line'}
            disabled={playing}
            onChange={(e) => {
              setAutomatic(e.target.value === 'auto')
              reset()
            }}
          >
            <option value="auto">{t('标点与换行断句', 'Punctuation and lines')}</option>
            <option value="line">{t('只按换行断句', 'Line breaks only')}</option>
          </Select>
          <Select
            aria-label={t('字幕范围', 'Caption range')}
            value={scope}
            disabled={playing || working}
            onChange={(e) => {
              const next = e.target.value
              setScope(next)
              setSpeaking([])
              if (
                voice &&
                next !== 'clip' &&
                next === 'range' &&
                region &&
                clip &&
                (region.start >= end(clip) || region.end <= clip.start)
              )
                setMode('weight')
              reset()
            }}
          >
            {region && <option value="range">{t('入点到出点', 'In to out')}</option>}
            {clip && <option value="clip">{t('所选片段', 'Selected clip')}</option>}
            <option value="all">{t('全片', 'Entire project')}</option>
          </Select>
          <Select
            aria-label={t('字幕计时', 'Caption timing')}
            value={mode}
            disabled={playing || working}
            onChange={(e) => {
              setMode(e.target.value)
              reset()
            }}
          >
            <option value="weight">{t('按字数分配', 'By text length')}</option>
            <option value="equal">{t('等时长', 'Equal time')}</option>
            <option value="voice" disabled={!canAnalyze}>
              {t('按原声停顿', 'Speech pauses')}
            </option>
            <option value="tap">{t('逐句打点', 'Tap to time')}</option>
          </Select>
        </div>
        {voice ? (
          <div className="script-audio">
            <span>
              {t(
                '仅对齐所选片段与范围重合的原声，根据停顿估算时间。',
                'Timing uses pauses in the selected clip within this range. ',
              )}
              {speaking.length > 0 &&
                t(`检测到 ${speaking.length} 个有声段。`, `Speech segments found · ${speaking.length}`)}
            </span>
            <button className="secondary" onClick={analyze} disabled={working}>
              {working ? t('分析中', 'Analyzing') : t('分析停顿', 'Find pauses')}
            </button>
          </div>
        ) : manual ? (
          <div className="script-audio">
            <span>
              {playing
                ? t(`第 ${taps.length + 1} 句 · `, `Line ${taps.length + 1} · `) + lines[taps.length]
                : t(
                    '首句从范围起点开始，听到下一句时按空格。最后一句延续到范围结束。',
                    'The first line starts at the in point. Press Space at each new line. The last line runs to the out point.',
                  )}
            </span>
            {playing ? (
              <>
                <button className="secondary" onClick={stop}>
                  {t('停止', 'Stop')}
                </button>
                <button className="primary" onClick={tap}>
                  {t('下一句', 'Next line')}
                </button>
              </>
            ) : (
              <button className="secondary" disabled={lines.length < 2 || tooFast} onClick={start}>
                <Play />
                {taps.length ? t('重新打点', 'Retake') : t('开始打点', 'Start timing')}
              </button>
            )}
          </div>
        ) : (
          <p>
            {!source
              ? t(
                  '选中带原声的音视频片段，可按停顿对齐。',
                  'Select an audio or video clip to align captions with pauses. ',
                )
              : ''}
            {t('过长的句子会自动拆短。', 'Long lines are split automatically.')}
          </p>
        )}
        <div className="script-stats" role="status">
          {timecode(range.start)} – {timecode(range.end)} ·{' '}
          {t(`共 ${lines.length} 句`, `Lines · ${lines.length}`)}
        </div>
        {lines.length > 0 && (
          <div className="script-rows">
            {lines.map((text, i) => {
              const time = cues[i]?.start ?? (manual ? (i ? taps[i - 1] : range.start) : undefined)
              return (
                <div key={i} className={playing && i === taps.length ? 'on' : ''}>
                  <span>{time === undefined ? t('待计时', 'Untimed') : timecode(time)}</span>
                  <span>{text}</span>
                </div>
              )
            })}
          </div>
        )}
        {error || tooFast || (voice && lines.length && speaking.length && !cues.length) ? (
          <p role="alert">
            {error ||
              t('字幕过密，请减少句数或扩大范围。', 'Too many lines. Remove some or extend the range.')}
          </p>
        ) : null}
        <footer>
          <span>
            {t('将新建文字轨道，保留原有字幕', 'Adds a text track and keeps existing captions.')}
          </span>
          <button className="secondary" onClick={cancel}>
            {t('取消', 'Cancel')}
          </button>
          <button className="primary" disabled={!cues.length || playing || working} onClick={apply}>
            {t('生成字幕', 'Create captions')}
          </button>
        </footer>
      </div>
    </Modal>
  )
}

export function ScriptCaptions() {
  const [open, setOpen] = useState(false)
  const enabled = useEditor((s) => !!s.project.clips.length && !s.busy && !s.exporting)
  return (
    <>
      <button
        className="secondary script-open"
        disabled={!enabled}
        title={
          enabled
            ? t('把已有文稿转换为时间线字幕', 'Convert a script to timeline captions')
            : t('请先添加时间线片段', 'Add clips to the timeline first.')
        }
        onClick={() => {
          update({ playing: false })
          setOpen(true)
        }}
      >
        <FileText />
        {t('文稿配字幕', 'Script to captions')}
      </button>
      {open && createPortal(<ScriptEditor close={() => setOpen(false)} />, document.body)}
    </>
  )
}
