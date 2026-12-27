import { useRef, useState } from 'react'
import { BookmarkPlus, Copy, Download, Trash2 } from 'lucide-react'
import { triggerDownload } from './download'
import { commit, current, seek, useEditor } from './editor'
import { t } from './i18n'
import { chapters, chapterText, mergeChapters, type MarkerSet } from './markers'
import { duration, frame, timecode } from './model'
import { Modal, Tool } from './ui'
import './markers.css'

export function MarkerPanel({ close }: { close: () => void }) {
  const [{ project, time: origin }] = useState(current)
  const at = useEditor((s) => s.time)
  const total = duration(project)
  const [draft, setDraft] = useState<MarkerSet>(() => ({
    markers: [...new Set(project.markers)].sort((a, b) => a - b),
    markerLabels: project.markerLabels,
  }))
  const [dirty, setDirty] = useState(false)
  const [paste, setPaste] = useState(false)
  const [input, setInput] = useState('')
  const result = paste && input.trim() ? mergeChapters(draft, input, total) : undefined
  const [conflict, setConflict] = useState(false)
  const [status, setStatus] = useState('')
  const list = chapters(draft, total)
  const sameSecond = list.some(
    ({ start }, i) => i > 0 && Math.floor(start) === Math.floor(list[i - 1].start),
  )
  async function copy() {
    try {
      await navigator.clipboard.writeText(chapterText(list, sameSecond))
      setStatus(
        sameSecond
          ? t(
              '同一秒有多个章节，已保留毫秒。',
              'Multiple chapters in one second. Copied with milliseconds.',
            )
          : t('已复制整秒时间戳。', 'Copied timestamps in whole seconds.'),
      )
    } catch {
      setStatus(
        t('无法访问剪贴板，请下载 TXT。', 'Clipboard unavailable. Download the TXT file instead.'),
      )
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([chapterText(list, true)], { type: 'text/plain;charset=utf-8' }),
    )
    try {
      triggerDownload(url, project.name + '-chapters.txt')
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
  }
  const fields = useRef(new Map<number, HTMLInputElement>())
  function change(next: MarkerSet) {
    setDraft(next)
    setStatus('')
    setDirty(true)
  }
  function add(time: number) {
    const pos = draft.markers.find((n) => frame(n) === frame(time)) ?? Math.min(total, frame(time))
    if (!draft.markers.includes(pos))
      change({ ...draft, markers: [...draft.markers, pos].sort((a, b) => a - b) })
    requestAnimationFrame(() => fields.current.get(pos)?.select())
  }
  function cancel() {
    if (current().project.id === project.id) seek(origin)
    close()
  }
  function apply() {
    if (dirty) {
      if (current().project !== project) return setConflict(true)
      commit(draft)
    }
    close()
  }
  return (
    <Modal title={t('标记与章节', 'Markers and chapters')} close={cancel}>
      <div className="marker-panel">
        {paste ? (
          <>
            <label>
              {t('每行一个时间和章节名', 'One timestamp and title per line')}
              <textarea
                autoFocus
                rows={6}
                maxLength={100000}
                placeholder={t('00:00 开场\n00:10 海边', '00:00 Intro\n00:10 At the beach')}
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </label>
            <p aria-live="polite">
              {result?.error ? (
                <span className="danger">
                  {t(
                    `第 ${result.error} 行无效。请检查时间是否重复或超出片长，标题最多 120 字。`,
                    `Check line ${result.error}. Use unique times within the timeline and titles up to 120 characters.`,
                  )}
                </span>
              ) : result?.draft ? (
                t(
                  `将合并 ${result.count} 章，替换 ${result.replaced} 个同一位置的标题。`,
                  `Merge ${result.count} chapters and replace ${result.replaced} existing titles at matching times.`,
                )
              ) : (
                t('可粘贴分:秒、时:分:秒或完整帧时间码。', 'Use mm:ss, hh:mm:ss or hh:mm:ss:ff.')
              )}
            </p>
            <footer>
              <button className="secondary" onClick={() => setPaste(false)}>
                {t('返回', 'Back')}
              </button>
              <button
                className="primary"
                disabled={!result?.draft}
                onClick={() => {
                  if (!result?.draft) return
                  change(result.draft)
                  setInput('')
                  setPaste(false)
                }}
              >
                {t('合并到列表', 'Merge into list')}
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="marker-actions">
              <button className="secondary" onClick={() => add(at)}>
                <BookmarkPlus />
                {t('播放头处', 'At playhead')} {timecode(at)}
              </button>
              <button className="flat" onClick={() => add(0)}>
                {t('添加片头', 'Add at start')}
              </button>
              <button className="flat" onClick={() => setPaste(true)}>
                {t('粘贴章节', 'Paste chapters')}
              </button>
            </div>
            <p>
              {t(
                '点击时间码定位。给标记命名即可创建章节，留空可保留普通标记。',
                'Click a timecode to seek. Name a marker to create a chapter or leave it blank for a plain marker.',
              )}
            </p>
            <ul className="marker-list">
              {draft.markers.map((n) => {
                const label = draft.markerLabels?.[n] ?? ''
                const stamp = timecode(n)
                return (
                  <li key={n} className={label.trim() ? 'named' : ''}>
                    <button
                      disabled={n > total}
                      aria-current={frame(at) === frame(n) ? 'time' : undefined}
                      onClick={() => seek(n)}
                    >
                      {stamp}
                    </button>
                    <input
                      ref={(el) => {
                        if (el) fields.current.set(n, el)
                        else fields.current.delete(n)
                      }}
                      aria-label={t('章节名 ', 'Chapter title ') + stamp}
                      maxLength={120}
                      placeholder={t('未命名标记', 'Unnamed marker')}
                      value={label}
                      onChange={(e) =>
                        change({
                          ...draft,
                          markerLabels: { ...draft.markerLabels, [n]: e.target.value },
                        })
                      }
                    />
                    <Tool
                      title={t('删除标记 ', 'Delete marker ') + stamp}
                      onClick={() => {
                        const labels = { ...draft.markerLabels }
                        delete labels[n]
                        change({ markers: draft.markers.filter((m) => m !== n), markerLabels: labels })
                      }}
                    >
                      <Trash2 />
                    </Tool>
                  </li>
                )
              })}
            </ul>
            {list.length > 0 && (
              <div className="chapter-output">
                <div className="chapter-strip" aria-hidden="true">
                  {list.map(({ title, start, end }) => (
                    <span
                      key={start}
                      style={{
                        left: (start / total) * 100 + '%',
                        width: ((end - start) / total) * 100 + '%',
                      }}
                    >
                      {title}
                    </span>
                  ))}
                </div>
                <div className="marker-actions">
                  <b>
                    {t(`${list.length} 个章节`, `${list.length} chapter${list.length === 1 ? '' : 's'}`)}
                  </b>
                  <button className="flat" onClick={copy}>
                    <Copy />
                    {t('复制时间戳', 'Copy timestamps')}
                  </button>
                  <button className="flat" onClick={download}>
                    <Download />
                    {t('下载 TXT', 'Download TXT')}
                  </button>
                </div>
                {status && <p role="status">{status}</p>}
              </div>
            )}
            {conflict && (
              <p className="danger" role="alert">
                {t('项目已修改，请重新打开标记列表。', 'Project changed. Reopen the marker list.')}
              </p>
            )}
            <footer>
              <button className="secondary" onClick={cancel}>
                {t('取消', 'Cancel')}
              </button>
              <button className="primary" onClick={apply}>
                {t('完成', 'Done')}
              </button>
            </footer>
          </>
        )}
      </div>
    </Modal>
  )
}
