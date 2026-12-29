import { t } from './i18n'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Upload } from 'lucide-react'
import { commit, current, seek, selected, tell, useEditor } from './editor'
import { makeClip, uid, dimensions, timecode, workRange } from './model'
import type { Project, Track } from './model'
import { captionsInRange, parseSubtitles, formatSrt, formatTranscript, formatVtt } from './subtitles'
import { triggerDownload } from './download'
import { laneName } from './trackTools'
import { Modal, Select } from './ui'

export function captionStyle() {
  const [w, h] = dimensions(current().project.ratio)
  return { size: 42, y: Math.round((h / w) * 1280 * 0.36), backing: true, bold: false }
}

async function importCaptions(file: File) {
  const id = current().project.id
  try {
    const cues = parseSubtitles(await file.text()).sort((a, b) => a.start - b.start)
    const p = current().project
    if (p.id !== id || current().exporting) return
    const tracks: Track[] = [],
      ends: number[] = []
    const style = captionStyle()
    const clips = cues.map((cue) => {
      let index = ends.findIndex((n) => n <= cue.start + 0.0001)
      if (index < 0) {
        index = tracks.length
        tracks.push({ kind: 'text', id: uid() })
      }
      ends[index] = cue.start + cue.length
      const longest = Math.max(...cue.text.split('\n').map((s) => Array.from(s).length))
      const size = Math.min(style.size, Math.max(12, Math.floor(1120 / longest)))
      return makeClip(tracks[index].id, cue.start, cue.length, {
        ...style,
        size,
        text: cue.text,
        y: style.y - index * 96,
      })
    })
    commit({ tracks: [...tracks, ...p.tracks], clips: [...p.clips, ...clips] }, clips[0].id)
    seek(clips[0].start)
    tell(
      t(
        `已导入 ${clips.length} 条字幕`,
        `Imported ${clips.length} ${clips.length === 1 ? 'caption' : 'captions'}`,
      ),
    )
  } catch (e) {
    tell(e instanceof Error ? e.message : t('字幕导入失败', 'Caption import failed'))
  }
}

export function CaptionExport({
  project,
  initialTrack,
  close,
}: {
  project: Project
  initialTrack?: string
  close: () => void
}) {
  const [trackId, setTrackId] = useState(initialTrack)
  const [format, setFormat] = useState('srt')
  const [copied, setCopied] = useState('')
  const range = workRange(project)
  const [part, setPart] = useState(!!range)
  const tracks = project.tracks
    .filter((track) => track.kind === 'text')
    .map((track) => ({
      track,
      clips: project.clips
        .filter((c) => c.track === track.id && c.text.trim())
        .sort((a, b) => a.start - b.start),
    }))
    .filter(({ clips }) => clips.length)
  const source = tracks.find(({ track }) => track.id === trackId) ?? tracks[0]
  const clips = source?.clips ?? []
  const cues = part && range ? captionsInRange(clips, range) : clips
  const stringify = format === 'txt' ? formatTranscript : format === 'vtt' ? formatVtt : formatSrt
  async function copy() {
    try {
      await navigator.clipboard.writeText(stringify(cues))
      setCopied(t('已复制到剪贴板', 'Copied to clipboard'))
    } catch {
      setCopied(t('无法访问剪贴板，请下载文件', 'Clipboard unavailable. Download the file instead.'))
    }
  }
  function download() {
    const body = stringify(cues)
    if (!body) return tell(t('请先添加字幕', 'Add captions first'))
    const blob =
      format === 'vtt'
        ? new Blob([body], { type: 'text/vtt;charset=utf-8' })
        : new Blob(['\uFEFF', body], { type: 'text/plain;charset=utf-8' })
    const href = URL.createObjectURL(blob)
    try {
      triggerDownload(href, project.name + '.' + format)
      close()
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(href), 30000)
    }
  }
  return (
    <Modal title={t('导出字幕', 'Export captions')} close={close}>
      <p>{t('文字轨道', 'Text track')}</p>
      <Select
        aria-label={t('选择文字轨道', 'Choose text track')}
        value={source?.track.id ?? ''}
        onChange={(e) => {
          setCopied('')
          setTrackId(e.target.value)
        }}
      >
        {tracks.map(({ track, clips }) => (
          <option key={track.id} value={track.id}>
            {laneName(project.tracks, track)} · {clips[0].text.slice(0, 32)}
          </option>
        ))}
      </Select>
      {range && (
        <>
          <p>{t('导出范围', 'Export range')}</p>
          <Select
            aria-label={t('导出范围', 'Export range')}
            value={part ? 'range' : 'all'}
            onChange={(e) => {
              setCopied('')
              setPart(e.target.value === 'range')
            }}
          >
            <option value="all">{t('完整时间线', 'Full timeline')}</option>
            <option value="range">
              {t('入点至出点', 'In to Out')}　{timecode(range.start)} – {timecode(range.end)}
            </option>
          </Select>
        </>
      )}
      <p>{t('字幕格式', 'Caption format')}</p>
      <Select
        aria-label={t('字幕格式', 'Caption format')}
        value={format}
        onChange={(e) => {
          setCopied('')
          setFormat(e.target.value)
        }}
      >
        <option value="srt">SubRip (.srt)</option>
        <option value="vtt">WebVTT (.vtt)</option>
        <option value="txt">
          {t('纯文稿，无时间码 (.txt)', 'Plain transcript, no timestamps (.txt)')}
        </option>
      </Select>
      <p role="status">
        {copied ||
          (!cues.length
            ? t('范围内没有字幕，请切换轨道或范围', 'No captions here. Change the track or range.')
            : t(
                `共 ${cues.length} 条字幕`,
                `${cues.length} ${cues.length === 1 ? 'caption' : 'captions'}`,
              ) +
              (part && range && format !== 'txt'
                ? t('，时间码以入点为零', '. Timestamps start at the In point.')
                : ''))}
      </p>
      <footer>
        <button className="secondary" onClick={copy} disabled={!cues.length}>
          {t('复制', 'Copy')} {format.toUpperCase()}
        </button>
        <button className="primary" onClick={download} disabled={!cues.length}>
          <Download />
          {t('下载', 'Download')} {format.toUpperCase()}
        </button>
      </footer>
    </Modal>
  )
}

export function Captions() {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const clip = useEditor(selected)
  const project = useEditor((s) => s.project)
  const enabled = project.clips.some((c) => !c.asset && c.text.trim())
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        accept=".srt,.vtt"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) importCaptions(file)
          e.target.value = ''
        }}
      />
      <div className="caption-actions">
        <button
          className="import"
          title={t('导入 SRT 或 WebVTT 字幕', 'Import SRT or WebVTT captions')}
          onClick={() => input.current?.click()}
        >
          <Upload />
          {t('导入字幕', 'Import captions')}
        </button>
        <button
          className="import"
          disabled={!enabled}
          title={t('选择文字轨道并导出字幕', 'Choose a text track and export captions')}
          onClick={() => setOpen(true)}
        >
          <Download />
          {t('导出字幕', 'Export captions')}
        </button>
      </div>
      {open &&
        createPortal(
          <CaptionExport project={project} initialTrack={clip?.track} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  )
}
