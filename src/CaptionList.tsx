import { t } from './i18n'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Captions,
  ChevronDown,
  ChevronUp,
  LocateFixed,
  Paintbrush,
  ReplaceAll,
  TriangleAlert,
} from 'lucide-react'
import { commit, current, locked, seek, selected, tell, update, useEditor } from './editor'
import { end, type Clip } from './model'
import { captionIssue, retimeCaption, stepCaption } from './captionReview'
import { laneName } from './trackTools'
import { Modal, Select, Tool } from './ui'
import './caption-list.css'

const captionCount = (n: number) => `${n} ${n === 1 ? 'caption' : 'captions'}`
function stamp(seconds: number) {
  const ms = Math.round(seconds * 1000)
  const parts = [Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  if (ms >= 3600000) parts.unshift(Math.floor(ms / 3600000))
  return (
    parts.map((n) => String(n).padStart(2, '0')).join(':') + '.' + String(ms % 1000).padStart(3, '0')
  )
}

function CueTime({
  label,
  seconds,
  disabled,
  apply,
}: {
  label: string
  seconds: number
  disabled?: boolean
  apply: (seconds: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <label>
      {label}
      <input
        type="number"
        min={0}
        step={0.001}
        disabled={disabled}
        value={draft ?? +seconds.toFixed(3)}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.preventDefault()
            setDraft(undefined)
          }
        }}
        onBlur={() => {
          if (draft !== undefined && draft !== '' && +draft !== +seconds.toFixed(3)) apply(+draft)
          setDraft(undefined)
        }}
      />
    </label>
  )
}

function CaptionEditor({ close }: { close: () => void }) {
  const project = useEditor((s) => s.project)
  const tracks = project.tracks.filter(
    (t) => t.kind === 'text' && project.clips.some((c) => c.track === t.id),
  )
  const [initial] = useState(current)
  const listRef = useRef<HTMLDivElement>(null)
  const [trackId, setTrackId] = useState(() => selected(current())?.track)
  const [active, setActive] = useState(initial.selection)
  const [located, setLocated] = useState('')
  const [cursor, setCursor] = useState('')
  const [drafts, setDrafts] = useState(() => new Map<string, Clip>())
  const [find, setFind] = useState('')
  const [replacement, setReplacement] = useState('')
  const [offset, setOffset] = useState('0.5')
  const [message, setMessage] = useState('')
  const track = tracks.find((t) => t.id === trackId) ?? tracks[0]
  const rows = project.clips
    .filter((c) => c.track === track.id)
    .map((c) => drafts.get(c.id) ?? c)
    .sort((a, b) => a.start - b.start)
  const activeRow = rows.find((c) => c.id === active) ?? rows[0]
  const matches = find ? rows.filter((c) => c.text.includes(find)) : []
  const hits = matches.length
  const issues = new Map<Clip, string>()
  for (const c of rows) {
    const reason = captionIssue(c)
    if (reason) issues.set(c, reason)
  }

  function review() {
    const target = stepCaption([...issues.keys()], cursor, 1)
    if (!target) return
    locate(target)
    setMessage('#' + (rows.indexOf(target) + 1) + ' · ' + issues.get(target))
  }
  function retime(edge: 'start' | 'end', seconds: number) {
    if (track.locked) return
    const next = retimeCaption(rows, activeRow, edge, seconds)
    if (!next)
      return setMessage(
        t(
          '请至少保留一帧，并避免与前后字幕重叠',
          'Keep at least one frame and avoid overlapping adjacent captions.',
        ),
      )
    change([next], stamp(next.start) + ' – ' + stamp(end(next)))
  }

  function change(items: Clip[], notice = '') {
    const next = new Map(drafts)
    for (const c of items) next.set(c.id, c)
    setDrafts(next)
    setMessage(notice)
  }
  function replace() {
    const items = matches.map((c) => ({ ...c, text: c.text.split(find).join(replacement) }))
    change(items, t(`已替换 ${items.length} 条字幕`, `Replaced text in ${captionCount(items.length)}`))
  }
  function unify() {
    const { font, size, color, bold, shadow, backing, stroke, strokeColor, tracking, align } = activeRow
    const style = { font, size, color, bold, shadow, backing, stroke, strokeColor, tracking, align }
    change(
      rows.filter((c) => c !== activeRow).map((c) => ({ ...c, ...style })),
      t(
        `已按第 ${rows.indexOf(activeRow) + 1} 条统一本轨样式`,
        `Applied the style of caption ${rows.indexOf(activeRow) + 1} to the track`,
      ),
    )
  }
  function shift() {
    const delta = Math.max(-rows[0].start, Number(offset))
    if (!delta)
      return setMessage(t('首句已在起点，无法继续提前', 'The first caption already starts at zero'))
    const firstAtStart = delta !== Number(offset)
    change(
      rows.map((c) => ({ ...c, start: c.start + delta })),
      firstAtStart
        ? t('已平移至首句从零秒开始', 'Shifted the first caption to zero')
        : t(
            `全轨已${delta < 0 ? '提前' : '推迟'}${Math.abs(delta)} 秒`,
            `Track shifted ${Math.abs(delta)} s ${delta < 0 ? 'earlier' : 'later'}`,
          ),
    )
  }
  function locate(c: Clip) {
    setActive(c.id)
    setLocated(c.id)
    setCursor(c.id)
    update({ selection: c.id, group: [] })
    seek(c.start)
    listRef.current?.children.item(rows.indexOf(c))?.scrollIntoView({ block: 'nearest' })
    setMessage(t('已定位到 ', 'Jumped to ') + stamp(current().time))
  }
  function jump(direction: -1 | 1) {
    const target = stepCaption(matches, cursor, direction)
    if (!target) return
    locate(target)
    const position = matches.indexOf(target) + 1
    setMessage(
      t(`第 ${position} / ${hits} 个匹配`, `Match ${position} of ${hits}`) + ' · ' + stamp(target.start),
    )
  }
  function cancel() {
    if (located) {
      update({ selection: initial.selection, group: initial.group })
      seek(initial.time)
    }
    close()
  }
  function apply() {
    if (drafts.size) {
      const clips = project.clips.map((c) => (locked(project, c) ? c : (drafts.get(c.id) ?? c)))
      commit({ clips }, activeRow.id)
      seek(activeRow.start)
      tell(t(`已更新 ${drafts.size} 条字幕`, `Updated ${captionCount(drafts.size)}`))
    }
    close()
  }
  return (
    <Modal title={t('批量编辑字幕', 'Edit captions')} close={cancel}>
      <div className="caption-batch">
        <div className="batch-settings">
          <Select
            aria-label={t('选择文字轨道', 'Choose text track')}
            value={track.id}
            onChange={(e) => {
              setTrackId(e.target.value)
              setCursor('')
              setMessage('')
            }}
          >
            {tracks.map((lane) => {
              const list = project.clips.filter((c) => c.track === lane.id)
              return (
                <option key={lane.id} value={lane.id}>
                  {laneName(project.tracks, lane)} · {t(`${list.length} 条`, captionCount(list.length))}{' '}
                  · {list[0].text.slice(0, 12)}
                  {lane.locked ? t('（锁定）', ' (locked)') : ''}
                </option>
              )
            })}
          </Select>
          <button
            className="secondary"
            disabled={track.locked || rows.length < 2}
            onClick={unify}
            title={t(
              '用选中字幕的字体、颜色、描边和对齐方式统一本轨',
              'Apply the selected caption’s font, color, stroke and alignment to this track',
            )}
          >
            <Paintbrush />
            {t('统一为选中样式', 'Match style')}
          </button>
        </div>
        <div className="batch-replace">
          <input
            aria-label={t('查找字幕', 'Find captions')}
            value={find}
            placeholder={t('查找文字', 'Find text')}
            onChange={(e) => {
              setFind(e.target.value)
              setCursor('')
              setMessage('')
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              jump(e.shiftKey ? -1 : 1)
            }}
          />
          <div className="batch-search-nav">
            <Tool
              title={t('上个匹配 (Shift+Enter)', 'Previous match (Shift+Enter)')}
              disabled={!hits}
              onClick={() => jump(-1)}
            >
              <ChevronUp />
            </Tool>
            <Tool
              title={t('下个匹配 (Enter)', 'Next match (Enter)')}
              disabled={!hits}
              onClick={() => jump(1)}
            >
              <ChevronDown />
            </Tool>
          </div>
          <input
            aria-label={t('替换为', 'Replace with')}
            value={replacement}
            disabled={track.locked}
            placeholder={t('替换为', 'Replace with')}
            onChange={(e) => setReplacement(e.target.value)}
          />
          <button
            className="secondary"
            disabled={track.locked || !hits || find === replacement}
            onClick={replace}
          >
            <ReplaceAll />
            {t('全部替换', 'Replace all')}
          </button>
        </div>
        <div className="batch-offset">
          <span>{t('偏移秒数', 'Offset (s)')}</span>
          <input
            type="number"
            aria-label={t('偏移秒数', 'Offset (s)')}
            value={offset}
            step={0.1}
            disabled={track.locked}
            onChange={(e) => setOffset(e.target.value)}
          />
          <span>{t('负数提前，正数推迟', 'Negative for earlier, positive for later')}</span>
          <button
            className="secondary"
            disabled={
              track.locked || !Number(offset) || !Number.isSafeInteger(Math.round(+offset * 1000))
            }
            onClick={shift}
          >
            {t('整轨平移', 'Shift track')}
          </button>
        </div>
        <div key={track.id} ref={listRef} className="batch-rows">
          {rows.map((c, i) => (
            <div
              key={c.id}
              className={
                'batch-row' +
                (activeRow.id === c.id ? ' active' : '') +
                (find && c.text.includes(find) ? ' found' : '')
              }
            >
              <button
                aria-label={t(`定位第 ${i + 1} 条字幕`, `Jump to caption ${i + 1}`)}
                onClick={() => locate(c)}
                title={t('定位到字幕起点', 'Jump to caption start')}
              >
                <span>
                  {issues.has(c) ? (
                    <span className="batch-warning" title={issues.get(c)}>
                      <TriangleAlert />
                    </span>
                  ) : (
                    <LocateFixed />
                  )}
                  {i + 1}
                </span>
                <span>
                  {stamp(c.start)}
                  <br />
                  {stamp(end(c))}
                </span>
              </button>
              <textarea
                aria-label={t(`第 ${i + 1} 条字幕`, `Caption ${i + 1}`)}
                rows={2}
                value={c.text}
                disabled={track.locked}
                onFocus={() => {
                  setActive(c.id)
                  setCursor(c.id)
                  setMessage('')
                }}
                onChange={(e) => change([{ ...c, text: e.target.value }])}
              />
            </div>
          ))}
        </div>
        <div className="batch-timing">
          <span>#{rows.indexOf(activeRow) + 1}</span>
          <CueTime
            key={activeRow.id + '-start'}
            label={t('起点 (秒)', 'Start (s)')}
            seconds={activeRow.start}
            disabled={track.locked}
            apply={(seconds) => retime('start', seconds)}
          />
          <CueTime
            key={activeRow.id + '-end'}
            label={t('终点 (秒)', 'End (s)')}
            seconds={end(activeRow)}
            disabled={track.locked}
            apply={(seconds) => retime('end', seconds)}
          />
          <button
            className="secondary"
            disabled={!issues.size}
            onClick={review}
            title={t(
              '定位下一条空白、行数过多或语速过快的字幕',
              'Jump to the next empty, multi-line or fast caption',
            )}
          >
            <TriangleAlert />
            {t(`${issues.size} 条待检查`, `Review (${issues.size})`)}
          </button>
        </div>
        <div className="batch-status" role="status">
          {message ||
            (track.locked && !find
              ? t('此轨道已锁定，仅可查看和定位', 'Track locked. You can view and jump to captions.')
              : find
                ? t(`本轨匹配 ${hits} 条`, `Matches on this track · ${hits}`)
                : issues.get(activeRow) ||
                  t(
                    '点击左侧时间定位，选中文字可作为样式参考',
                    'Click a time to jump. Select a caption to copy its style.',
                  ))}
        </div>
        <footer>
          <span>{t(`已改 ${drafts.size} 条`, `${drafts.size} edited`)}</span>
          <button className="secondary" onClick={cancel}>
            {t('取消', 'Cancel')}
          </button>
          <button className="primary" onClick={apply} disabled={!drafts.size && !located}>
            {t('应用', 'Apply')}
          </button>
        </footer>
      </div>
    </Modal>
  )
}

export function CaptionList() {
  const [open, setOpen] = useState(false)
  const enabled = useEditor((s) => s.project.clips.some((c) => !c.asset) && !s.busy && !s.exporting)
  return (
    <>
      <button
        className="caption-list-open secondary"
        disabled={!enabled}
        onClick={() => {
          update({ playing: false })
          setOpen(true)
        }}
      >
        <Captions />
        {t('批量编辑字幕', 'Edit captions')}
      </button>
      {open && createPortal(<CaptionEditor close={() => setOpen(false)} />, document.body)}
    </>
  )
}
