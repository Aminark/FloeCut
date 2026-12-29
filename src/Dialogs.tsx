import { language, t } from './i18n'
import { recentProjects } from './storage'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Check, Trash2, BookOpen } from 'lucide-react'
import { commit, current, openProject, removeProject, update, useEditor } from './editor'
import { dimensions, duration, blankProject, sample, timecode, workRange, type Project } from './model'
import { availableFormats, videoBitrate, type ExportFormat } from './export'
import { hasProjectAudio, probeOfflineFormats, videoFormats, type OfflineFormats } from './webcodecs'
import { gifBudget } from './gif'
import { renderFile } from './player'
import { triggerDownload } from './download'
import { Modal, Select, Tool } from './ui'
import { notifyExportSuccess } from './StarPrompt'

import { Montage } from './Montage'
import { MarkerPanel } from './MarkerPanel'
import { chapters } from './markers'
import './export.css'
export type DialogName = 'new' | 'rename' | 'projects' | 'keys' | 'export' | 'montage' | 'markers'
type Props = { close: () => void }

const keys = () => [
  [t('找功能', 'Find a tool'), 'Ctrl K'],
  [t('播放 / 暂停', 'Play / pause'), 'Space'],
  [t('上一帧 / 下一帧', 'Previous / next frame'), '←  →'],
  [t('分割所选片段', 'Split selected clips'), 'S'],
  [t('选择 / 刀片工具', 'Select / blade tool'), 'V  B'],
  [t('分割全部未锁定轨道', 'Split all unlocked tracks'), 'Shift S'],
  [
    t('多选片段 / 全选', 'Multi-select / select all'),
    t('Shift 点击  /  Ctrl A', 'Shift click  /  Ctrl A'),
  ],
  [t('复制 / 粘贴片段', 'Copy / paste clips'), 'Ctrl C  /  Ctrl V'],
  [t('原地复制到后方', 'Duplicate clips'), 'Ctrl D'],
  [t('添加或移除关键帧', 'Add / remove keyframe'), 'K'],
  [t('设置入点 / 出点', 'Set In / Out'), 'I  /  O'],
  [t('循环播放', 'Loop playback'), 'L'],
  [t('定格视频 / 保存画面', 'Freeze / save frame'), 'Shift F  /  Shift P'],
  [t('删除片段', 'Delete clips'), 'Delete'],
  [t('删除并闭合空隙', 'Ripple delete'), 'Shift Delete'],
  [t('添加 / 移除标记', 'Add / remove marker'), 'M'],
  [t('上个 / 下个剪辑点', 'Previous / next edit'), ',  .'],
  [t('上个 / 下个标记', 'Previous / next marker'), 'Shift ,  /  Shift .'],
  [t('预剪素材、替换或画中画', 'Trim, replace or overlay'), t('右键素材', 'Right-click media')],
  [
    t('轨道管理 / 复制片段属性', 'Track / clip options'),
    t('右键轨道 / 片段', 'Right-click track / clip'),
  ],
  [t('磁吸对齐', 'Snapping'), 'N'],
  [t('缩放时间线', 'Timeline zoom'), '−  +'],
  [t('撤销 / 重做', 'Undo / redo'), 'Ctrl Z  /  Ctrl Shift Z'],
  [t('保存项目', 'Save project'), 'Ctrl S'],
  [t('导出', 'Export'), 'Ctrl E'],
]
export function Dialog({ type, close }: { type: DialogName } & Props) {
  const project = useEditor((s) => s.project),
    recent = useEditor((s) => s.recent)
  const [name, setName] = useState(
    type === 'rename' ? project.name : t('未命名项目', 'Untitled project'),
  )
  const [removing, setRemoving] = useState('')
  const [query, setQuery] = useState('')
  const results = recent.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()))
  useEffect(() => {
    if (type !== 'projects') return
    let active = true
    const previous = current().recent
    recentProjects()
      .then((rows) => {
        if (active && current().recent === previous) update({ recent: rows })
      })
      .catch(() => {
        /* Keep the last known list when storage is unavailable. */
      })
    return () => {
      active = false
    }
  }, [type])
  const [switching, setSwitching] = useState(false)
  const dismiss = () => {
    if (!switching) close()
  }
  async function switchTo(target: Project | string, demo = false) {
    if (switching) return
    setSwitching(true)
    try {
      await openProject(target, demo)
    } finally {
      close()
    }
  }
  if (type === 'export') return <Export close={close} />
  if (type === 'montage') return <Montage close={close} />
  if (type === 'markers') return <MarkerPanel close={close} />
  if (type === 'keys')
    return (
      <Modal title={t('键盘快捷键', 'Keyboard shortcuts')} close={close}>
        <div className="keys">
          {keys().map(([action, key]) => (
            <div key={action}>
              {action}
              <kbd>{key}</kbd>
            </div>
          ))}
        </div>
        <a className="guide-link" target="_blank" rel="noopener" href="./guide.html">
          <BookOpen /> {t('查看完整剪辑指南', 'Open the editing guide')}
        </a>
      </Modal>
    )
  if (type === 'projects')
    return (
      <Modal title={t('本机项目', 'Local projects')} close={dismiss}>
        <input
          type="search"
          aria-label={t('搜索项目', 'Search projects')}
          placeholder={t('输入项目名搜索', 'Search by project name')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setRemoving('')
          }}
        />
        {!results.length && <p role="status">{t('未找到匹配的项目', 'No matching projects')}</p>}
        <ul className="projects">
          {results.map((p) => (
            <li key={p.id}>
              <button
                disabled={switching}
                onClick={() => {
                  if (p.id === project.id) close()
                  else switchTo(p.id)
                }}
              >
                <span className="project-summary">
                  <span title={p.name}>{p.name}</span>
                  {p.summary && (
                    <small>
                      {new Date(p.summary.savedAt).toLocaleString(
                        language() === 'zh' ? 'zh-CN' : 'en-US',
                        { dateStyle: 'short', timeStyle: 'short' },
                      )}
                      {' · '}
                      {timecode(p.summary.duration, false)}
                      {' · '}
                      {p.summary.ratio}
                      {' · '}
                      {p.summary.clips}
                      {t(' 个片段', p.summary.clips === 1 ? ' clip' : ' clips')}
                    </small>
                  )}
                </span>
                {p.id === project.id && <Check />}
              </button>
              {!switching &&
                p.id !== project.id &&
                (removing === p.id ? (
                  <button
                    className="danger"
                    onClick={() => {
                      removeProject(p.id)
                      setRemoving('')
                    }}
                  >
                    {t('确认删除', 'Confirm deletion')}
                  </button>
                ) : (
                  <Tool title={t('删除项目', 'Delete project')} onClick={() => setRemoving(p.id)}>
                    <Trash2 />
                  </Tool>
                ))}
            </li>
          ))}
        </ul>
        <p>
          {t(
            '项目仅保存在此浏览器。清除站点数据会删除本机项目和导入的素材。',
            'Projects are stored in this browser. Clearing site data deletes local projects and imported media.',
          )}
        </p>
        <button disabled={switching} className="secondary wide" onClick={() => switchTo(sample(), true)}>
          {t('打开新的示例短片', 'Open a fresh sample project')}
        </button>
      </Modal>
    )
  return (
    <Modal
      title={type === 'rename' ? t('重命名项目', 'Rename project') : t('新建项目', 'New project')}
      close={dismiss}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          if (type === 'new') {
            switchTo(blankProject(name.trim()))
            return
          }
          commit({ name: name.trim() })
          close()
        }}
      >
        <label>
          {t('项目名称', 'Project name')}
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <footer>
          <button type="button" className="secondary" onClick={dismiss}>
            {t('取消', 'Cancel')}
          </button>
          <button className="primary" disabled={switching || !name.trim()}>
            {type === 'new' ? t('创建', 'Create') : t('确定', 'OK')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Export({ close }: Props) {
  const project = useEditor((s) => s.project)
  const [videoSize, setVideoSize] = useState(720)
  const [gifSize, setGifSize] = useState(270)
  const [quality, setQuality] = useState(1)
  const region = workRange(project)
  const [part, setPart] = useState(region ? 'range' : 'all')
  const sections = useMemo(() => chapters(project, duration(project)), [project])
  const chapter = sections.find((c) => part === 'chapter-' + c.start)
  const [videoFps, setVideoFps] = useState(30)
  const [gifFps, setGifFps] = useState(12)
  const [offline, setOffline] = useState<OfflineFormats>({})
  const [probing, setProbing] = useState(true)
  const [choice, setChoice] = useState<ExportFormat>()
  const [realtime, setRealtime] = useState(false)
  const [runningMode, setRunningMode] = useState<'offline' | 'realtime'>()
  const [w, h] = dimensions(project.ratio, videoSize)
  useEffect(() => {
    let active = true
    setProbing(true)
    probeOfflineFormats(w, h, videoFps, quality).then((result) => {
      if (!active) return
      setOffline(result)
      setProbing(false)
    })
    return () => {
      active = false
    }
  }, [w, h, videoFps, quality])
  const recorder = useMemo(() => availableFormats(w, h, videoFps, quality), [w, h, videoFps, quality])
  const range = chapter ?? (part === 'range' && region ? region : { start: 0, end: duration(project) })
  const needsAudio = hasProjectAudio(project, range)
  const videos = videoFormats(offline, recorder, needsAudio)
  // Keep the resolution picker accessible if the current settings exceed the device's limits.
  const unsupported = !videos.formats.length && (videoSize !== 720 || videoFps !== 30 || quality !== 1)
  const formats: ExportFormat[] = unsupported ? ['mp4'] : [...videos.formats]
  formats.push('gif', 'wav')
  const labels = {
    mp4: 'MP4',
    webm: 'WebM',
    gif: t('GIF 动图', 'Animated GIF'),
    wav: t('WAV · 仅导出音频', 'WAV · Audio only'),
  }
  const format = choice && formats.includes(choice) ? choice : (videos.preferred ?? formats[0])
  const gif = format === 'gif'
  const wav = format === 'wav'
  const video = !gif && !wav
  const config = video && offline[format]
  const recordable = video && recorder.includes(format)
  const silent = video && videos.silent.includes(format)
  const fast = !!config && (!recordable || !!config.audio || !needsAudio)
  const useRealtime = recordable && (!fast || realtime)
  const size = gif ? gifSize : videoSize
  const fps = gif ? gifFps : videoFps
  const [customName, setName] = useState<string>()
  const name =
    customName ??
    (chapter
      ? (project.name + ' - ' + (sections.indexOf(chapter) + 1) + ' ' + chapter.title).slice(0, 90)
      : project.name)
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [url, setUrl] = useState('')
  const controller = useRef<AbortController>(null)
  const fileName = (name.trim() || t('导出文件', 'Export')).replace(/[<>:"/\\|?*]/g, '-') + '.' + format
  const cancel = () => {
    controller.current?.abort()
    if (url) window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    close()
  }
  async function start() {
    const ctrl = new AbortController()
    controller.current = ctrl
    setChoice(format)
    setRunningMode(useRealtime ? 'realtime' : 'offline')
    setProgress(0)
    setError('')
    try {
      const blob = await renderFile(
        format,
        size,
        ctrl.signal,
        setProgress,
        range,
        fps,
        quality,
        useRealtime ? 'realtime' : 'auto',
        setRunningMode,
      )
      if (ctrl.signal.aborted) return
      const src = URL.createObjectURL(blob)
      setUrl(src)
      triggerDownload(src, fileName)
      notifyExportSuccess()
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setProgress(undefined)
        setError(
          e instanceof Error
            ? e.message
            : t('导出失败，请尝试其他格式', 'Export failed. Try a different format.'),
        )
      }
    }
  }
  const total = range.end - range.start
  const [width, height] = dimensions(project.ratio, size)
  const oversized = gif && !gifBudget(width, height, total, fps)
  return (
    <Modal
      title={
        url
          ? t('导出完成', 'Export complete')
          : progress === undefined
            ? t('导出', 'Export')
            : t('正在导出', 'Exporting')
      }
      close={cancel}
    >
      {url ? (
        <>
          <p>
            {fileName}{' '}
            {t(
              '已生成，若未自动下载，请点击下方按钮。',
              'is ready. If the download did not start, use the button below.',
            )}
          </p>
          <footer>
            <a className="secondary" href={url} download={fileName}>
              <Download />
              {t('重新下载', 'Download again')}
            </a>
            <button className="primary" onClick={cancel}>
              {t('完成', 'Done')}
            </button>
          </footer>
        </>
      ) : progress !== undefined ? (
        <>
          <div className="export-info">
            {fileName}
            {!wav && <b>{Math.round(progress * 100)}%</b>}
          </div>
          <progress value={wav ? undefined : progress} max={1} />
          <p>
            {wav
              ? t('正在混合音轨并生成 WAV 文件。', 'Mixing the audio tracks and creating your WAV file.')
              : gif
                ? t('正在逐帧生成 GIF 动图。', 'Encoding the animated GIF frame by frame.')
                : runningMode === 'realtime'
                  ? t(
                      '正在实时录制，请保持此标签页可见。',
                      'Recording in real time. Keep this tab visible.',
                    )
                  : t(
                      '正在使用 WebCodecs 离线导出，可以切换标签页。',
                      'WebCodecs is encoding offline. You can switch tabs.',
                    )}
          </p>
          <footer>
            <button className="secondary" onClick={cancel}>
              {t('取消导出', 'Cancel export')}
            </button>
          </footer>
        </>
      ) : (
        <>
          <label>
            {t('文件名', 'File name')}
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={90} />
          </label>
          <label>
            {t('导出范围', 'Export range')}
            <Select
              aria-label={t('导出范围', 'Export range')}
              value={part}
              onChange={(e) => setPart(e.target.value)}
            >
              <option value="all">{t('完整时间线', 'Full timeline')}</option>
              {region && (
                <option value="range">
                  {t('入点至出点', 'In to Out')}　{timecode(region.start)} – {timecode(region.end)}
                </option>
              )}
              {sections.length > 0 && (
                <optgroup label={t('按章节导出', 'Export a chapter')}>
                  {sections.map(({ start, end, title }, index) => (
                    <option key={start} value={'chapter-' + start}>
                      {index + 1}. {title}　{timecode(start)} – {timecode(end)}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
          <label>
            {t('格式', 'Format')}
            <Select
              aria-label={t('格式', 'Format')}
              value={format}
              onChange={(e) => setChoice(e.target.value as ExportFormat)}
            >
              {formats.map((f) => (
                <option key={f} value={f}>
                  {labels[f]}
                  {(f === 'mp4' || f === 'webm') &&
                    videos.silent.includes(f) &&
                    t(' · 无声', ' · Video only')}
                </option>
              ))}
            </Select>
          </label>
          {!wav && (
            <div className="export-settings">
              <label>
                {t('分辨率', 'Resolution')}
                <Select
                  aria-label={t('分辨率', 'Resolution')}
                  value={size}
                  onChange={(e) => (gif ? setGifSize : setVideoSize)(+e.target.value)}
                >
                  {(gif ? [180, 270, 360] : [480, 720, 1080, 1440, 2160]).map((n) => (
                    <option key={n} value={n}>
                      {n}p{n === 1440 ? ' (2K)' : n === 2160 ? ' (4K)' : ''}　
                      {dimensions(project.ratio, n).join(' × ')}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t('目标帧率', 'Frame rate')}
                <Select
                  aria-label={t('目标帧率', 'Frame rate')}
                  value={fps}
                  onChange={(e) => (gif ? setGifFps : setVideoFps)(+e.target.value)}
                >
                  {(gif ? [8, 10, 12, 15, 20] : [24, 25, 30, 60]).map((n) => (
                    <option key={n} value={n}>
                      {n} fps
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          )}
          {video && (
            <label>
              {t('画质', 'Quality')}
              <Select
                aria-label={t('画质', 'Quality')}
                value={quality}
                onChange={(e) => setQuality(+e.target.value)}
              >
                <option value={0.55}>{t('节省空间', 'Smaller file')}</option>
                <option value={1}>{t('标准', 'Standard')}</option>
                <option value={1.7}>{t('高画质', 'High')}</option>
              </Select>
            </label>
          )}
          <div className="export-info">
            <span>
              {t('时长', 'Duration')} {+total.toFixed(2)} {t('秒', 's')}
            </span>
            {video && <span>{(videoBitrate(w, h, videoFps, quality) / 1e6).toFixed(1)} Mbps</span>}
            {wav ? (
              <span>{t('48 kHz · 16 位立体声', '48 kHz · 16-bit stereo')}</span>
            ) : (
              <span>{t('无水印', 'No watermark')}</span>
            )}
          </div>
          {video && fast && recordable && (
            <div className="export-modes" role="group" aria-label={t('导出方式', 'Export mode')}>
              <button className="flat" aria-pressed={!useRealtime} onClick={() => setRealtime(false)}>
                {t('极速离线', 'Fast offline')}
              </button>
              <button className="flat" aria-pressed={useRealtime} onClick={() => setRealtime(true)}>
                {t('兼容实时录制', 'Real-time recording')}
              </button>
            </div>
          )}
          <p>
            {wav ? (
              t(
                '将所选范围内所有未静音的音轨和视频原声混合为 WAV。',
                'Mix all unmuted audio and video soundtracks in the export range into one WAV file.',
              )
            ) : gif ? (
              t(
                'GIF 无声循环播放，最长 30 秒。可在时间线上按 I 和 O 选取短片段。',
                'GIFs loop silently and can last up to 30 seconds. Use I and O to select a short range.',
              )
            ) : probing ? (
              t('正在检测编码支持…', 'Checking encoder support…')
            ) : unsupported ? (
              <span className="danger">
                {t(
                  '当前设备不支持此设置，请调低分辨率或帧率。',
                  'Lower the resolution or frame rate for this device.',
                )}
              </span>
            ) : useRealtime ? (
              <>
                <strong>MediaRecorder</strong> ·{' '}
                {t('实时录制，请保持此标签页可见。', 'Real-time recording. Keep this tab visible.')}
              </>
            ) : (
              <>
                <strong className="on">WebCodecs</strong> ·{' '}
                {t('极速离线导出，支持后台运行。', 'Fast offline export. You can switch tabs.')}
              </>
            )}
          </p>
          {silent && !probing && (
            <p className="danger" role="alert">
              {videos.silent.includes(videos.preferred)
                ? t(
                    '此浏览器只能导出无声视频。可另存 WAV 音频。',
                    'This browser can only export silent video. Save the audio separately as WAV.',
                  )
                : t(
                    `此格式无法保留声音。请改选 ${labels[videos.preferred]}，或另存 WAV 音频。`,
                    `This format cannot include sound. Choose ${labels[videos.preferred]} or save the audio as WAV.`,
                  )}
            </p>
          )}
          {oversized && (
            <p className="danger">
              {t(
                '动图过大，请缩短选区、调低分辨率或降低帧率。',
                'GIF too large. Shorten the range or lower the resolution or frame rate.',
              )}
            </p>
          )}
          {error && <p className="danger">{error}</p>}
          <footer>
            <button className="secondary" onClick={cancel}>
              {t('取消', 'Cancel')}
            </button>
            <button
              className="primary"
              disabled={!duration(current().project) || oversized || (video && (probing || unsupported))}
              onClick={start}
            >
              <Download />
              {silent ? t('导出无声视频', 'Export silent video') : t('开始导出', 'Start export')}
            </button>
          </footer>
        </>
      )}
    </Modal>
  )
}
