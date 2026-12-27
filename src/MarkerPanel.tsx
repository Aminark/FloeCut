import { useRef, useState } from 'react'
import { BookmarkPlus, Trash2 } from 'lucide-react'
import { commit, current, seek, useEditor } from './editor'
import { t } from './i18n'
import { type MarkerSet } from './markers'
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
  const [conflict, setConflict] = useState(false)
  const fields = useRef(new Map<number, HTMLInputElement>())
  function change(next: MarkerSet) {
    setDraft(next)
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
        <div className="marker-actions">
          <button className="secondary" onClick={() => add(at)}>
            <BookmarkPlus />
            {t('播放头处', 'At playhead')} {timecode(at)}
          </button>
          <button className="flat" onClick={() => add(0)}>
            {t('添加片头', 'Add at start')}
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
                    change({ ...draft, markerLabels: { ...draft.markerLabels, [n]: e.target.value } })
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
      </div>
    </Modal>
  )
}
