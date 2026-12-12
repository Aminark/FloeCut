import { t } from './i18n'
import { useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { commit, current, seek, selected, tell, useEditor } from './editor'
import { makeClip, uid, dimensions } from './model'
import type { Track } from './model'
import { parseSubtitles, formatSrt } from './subtitles'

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

export function Captions() {
  const input = useRef<HTMLInputElement>(null)
  const clip = useEditor(selected)
  const project = useEditor((s) => s.project)
  const track =
    clip && !clip.asset
      ? clip.track
      : project.tracks.find((t) => t.kind === 'text' && project.clips.some((c) => c.track === t.id))?.id
  function download() {
    const body = formatSrt(project.clips.filter((c) => c.track === track))
    if (!body) return tell(t('请先添加字幕', 'Add captions first'))
    const link = document.createElement('a')
    link.download = project.name + '.srt'
    link.href = URL.createObjectURL(new Blob(['\uFEFF', body], { type: 'text/plain;charset=utf-8' }))
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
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
          disabled={!track}
          title={t('将选中的文字轨道导出为 SRT', 'Export selected text track as SRT')}
          onClick={download}
        >
          <Download />
          {t('导出 SRT', 'Export SRT')}
        </button>
      </div>
    </>
  )
}
