import { t } from './i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ClipboardCheck,
  Copy,
  CopyPlus,
  FoldHorizontal,
  PaintRoller,
  PenLine,
  Scissors,
  SquareDashedMousePointer,
  Trash2,
  ListChecks,
  ClipboardPaste,
  LockKeyholeOpen,
} from 'lucide-react'
import { copyClip, setRange } from './actions'
import { commit, current, edit, locked, seek, selectedClips, tell, update } from './editor'
import { clamp, end, frame, place, timecode, uid, type Clip, type Track } from './model'
import { pause } from './player'
import { Modal } from './ui'
import {
  adjacentTrack,
  changeTrack,
  laneName,
  pasteProperties,
  propertyTargets,
  sampleProperties,
  trackGap,
  type Category,
  type Sample,
} from './trackTools'
import './track-tools.css'

interface Target {
  x: number
  y: number
  track: Track
  time?: number
  clip?: Clip
}

export function useTrackMenu() {
  const [target, setTarget] = useState<Target>()
  const [source, setSource] = useState<Sample>()

  function open(e: MouseEvent, track: Track, time?: number, clip?: Clip) {
    e.preventDefault()
    e.stopPropagation()
    if (current().exporting || document.querySelector('dialog[open]')) return
    pause()
    if (clip) {
      const items = selectedClips()
      const other = items.includes(clip) ? items.filter((c) => c !== clip).map((c) => c.id) : []
      update({ selection: clip.id, group: other })
    }
    const bounds = e.currentTarget.getBoundingClientRect()
    const keyboard = !e.clientX && !e.clientY
    setTarget({
      x: keyboard ? bounds.left : e.clientX,
      y: keyboard ? bounds.bottom : e.clientY,
      track,
      time: keyboard && clip ? current().time : time,
      clip,
    })
  }
  return {
    open,
    menu: target && (
      <Tools target={target} close={() => setTarget(undefined)} source={source} copy={setSource} />
    ),
  }
}

function Context({
  target,
  close,
  children,
}: {
  target: Target
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    function reposition() {
      const { width, height } = el.getBoundingClientRect()
      el.style.left = clamp(target.x, 8, innerWidth - width - 8) + 'px'
      el.style.top = clamp(target.y, 8, innerHeight - height - 8) + 'px'
    }
    reposition()
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('resize', reposition)
      el.close()
    }
  }, [target])
  return (
    <dialog
      className="track-menu"
      aria-label={target.clip ? t('片段操作', 'Clip options') : t('轨道操作', 'Track options')}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % buttons.length)?.focus()
      }}
    >
      <div>{children}</div>
    </dialog>
  )
}

const categoryNames: Record<Category, string> = {
  调色与滤镜: 'Color and filters',
  裁剪与合成: 'Crop and blend',
  镜头移动: 'Motion',
  变换与不透明度: 'Transform and opacity',
  声音: 'Audio',
  淡入淡出: 'Fades',
  文字样式: 'Text style',
  文字入场: 'Text animation',
  整段关键帧: 'All keyframes',
}
const clipCount = (n: number) => t(`${n} 个片段`, `${n} ${n === 1 ? 'clip' : 'clips'}`)

function StyleDialog({ source, close }: { source: Sample; close: () => void }) {
  const { project } = current()
  const ids = new Set(selectedClips().map((c) => c.id))
  const options = [...propertyTargets(project, source, ids).values()]
  const available = [...new Set(options.flat())]
  const [chosen, setChosen] = useState<Category[]>(() => available.slice(0, 1))
  const count = options.filter((fields) => fields.some((f) => chosen.includes(f))).length
  function apply() {
    const result = pasteProperties(current().project, source, ids, chosen)
    close()
    if (!result.count)
      return tell(
        t('请选择可应用属性的未锁定片段', 'Select an unlocked clip with compatible properties'),
      )
    commit({ clips: result.clips })
    tell(t('已更新 ', 'Updated ') + clipCount(result.count))
  }
  return (
    <Modal title={t('选择性粘贴属性', 'Paste attributes')} close={close}>
      <p className="track-origin">
        {t('来源 ·', 'Source ·')} {source.label}
      </p>
      <div className="style-picker">
        {available.map((key) => (
          <button
            key={key}
            aria-pressed={chosen.includes(key)}
            onClick={() =>
              setChosen(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key])
            }
          >
            <span>{chosen.includes(key) && <Check />}</span>
            {t(key, categoryNames[key])}
          </button>
        ))}
      </div>
      <p>
        {chosen.includes('整段关键帧')
          ? t(
              '同类素材将按片段长度缩放并替换全部关键帧，包含变换和音量。',
              'For matching media types, replace all keyframes, including transform and volume. Timing adjusts to each clip’s length.',
            )
          : chosen.includes('变换与不透明度') || chosen.includes('声音')
            ? t(
                '变换和声音按复制位置取值，覆盖所选属性在目标片段上的动画。',
                'Transform and audio values at the copied frame replace the selected animations on the target clips.',
              )
            : t(
                '只应用到兼容的未锁定片段，保留原文字、素材和时长。',
                'Only compatible unlocked clips change. Text, media and duration stay the same.',
              )}
        {count < ids.size &&
          t(` 将跳过 ${clipCount(ids.size - count)}。`, ` Skipping ${clipCount(ids.size - count)}.`)}
      </p>
      <footer>
        <button className="secondary" onClick={close}>
          {t('取消', 'Cancel')}
        </button>
        <button className="primary" disabled={!count} onClick={apply}>
          {t('应用到 ', 'Apply to ') + clipCount(count)}
        </button>
      </footer>
    </Modal>
  )
}

function Tools({
  target,
  source,
  copy,
  close,
}: {
  target: Target
  source?: Sample
  copy: (s: Sample) => void
  close: () => void
}) {
  const [view, setView] = useState<'main' | 'rename' | 'remove' | 'style'>('main')
  const { track, clip, time } = target
  const { project: p, clipboard } = current()
  const [name, setName] = useState(track.name ?? '')
  const items = selectedClips()
  const editable = !items.some((c) => locked(p, c))
  const lane = p.clips.filter((c) => c.track === track.id).sort((a, b) => a.start - b.start)
  const label = laneName(p.tracks, track)
  const gap = time !== undefined && !clip ? trackGap(p, track.id, time) : undefined
  const last = !p.tracks.some((other) => other.kind === track.kind && other.id !== track.id)
  const run = (action: () => void) => () => {
    close()
    action()
  }
  function change(op: Parameters<typeof changeTrack>[2]) {
    const result = changeTrack(current().project, track.id, op)
    if (!result) return
    commit(result)
    if ((op === 'remove' || op === 'clear') && items.some((c) => c.track === track.id)) {
      const remaining = items.filter((c) => c.track !== track.id)
      update({ selection: remaining[0]?.id ?? '', group: remaining.slice(1).map((c) => c.id) })
    }
    if (op === 'duplicate' && track.kind !== 'text')
      tell(
        t(
          '已复制轨道，副本默认静音以避免声音叠加',
          'Track duplicated. The copy is muted to avoid doubling the audio.',
        ),
      )
  }
  function choose(clips: Clip[]) {
    update({ selection: clips[0].id, group: clips.slice(1).map((c) => c.id) })
  }
  if (view === 'rename')
    return (
      <Modal title={t('重命名轨道', 'Rename track')} close={close}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            run(() => change({ name }))()
          }}
        >
          <label>
            {t('轨道名称', 'Track name')}
            <input
              className="lane-input"
              autoFocus
              maxLength={32}
              value={name}
              placeholder={t('留空恢复默认名称', 'Leave blank for the default name')}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <footer>
            <button className="secondary" type="button" onClick={close}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary">{t('保存', 'Save')}</button>
          </footer>
        </form>
      </Modal>
    )
  if (view === 'remove')
    return (
      <Modal title={last ? t('清空轨道', 'Clear track') : t('删除轨道', 'Delete track')} close={close}>
        <p>
          {last
            ? t(
                `将保留「${label}」轨道，删除其中的 ${clipCount(lane.length)}。`,
                `Remove ${clipCount(lane.length)} from “${label}” and keep the track?`,
              )
            : t(
                `将删除「${label}」及其中的 ${clipCount(lane.length)}。`,
                `Delete “${label}” and its ${clipCount(lane.length)}?`,
              )}
          {t('素材库中的原文件会保留。', ' The original files will stay in your library.')}
        </p>
        <footer>
          <button className="secondary" onClick={close}>
            {t('取消', 'Cancel')}
          </button>
          <button className="secondary danger" onClick={run(() => change(last ? 'clear' : 'remove'))}>
            {t('确认删除', 'Confirm deletion')}
          </button>
        </footer>
      </Modal>
    )
  if (view === 'style' && source) return <StyleDialog source={source} close={close} />
  if (clip) {
    const at = clamp(frame(time ?? clip.start), clip.start, end(clip))
    return (
      <Context target={target} close={close}>
        <strong>
          {items.length > 1
            ? t(`已选 ${clipCount(items.length)}`, `${clipCount(items.length)} selected`)
            : label}{' '}
          · {timecode(at)}
        </strong>
        <button
          disabled={!editable || Math.min(at - clip.start, end(clip) - at) < 1 / 30 - 1e-6}
          onClick={run(() => {
            seek(at)
            edit('split')
          })}
        >
          <Scissors />
          {t('在此处分割', 'Split here')}
        </button>
        <button onClick={run(copyClip)}>
          <Copy />
          {t('复制片段', 'Copy clip')}
          <small>Ctrl+C</small>
        </button>
        <button disabled={!editable} onClick={run(() => edit('duplicate'))}>
          <CopyPlus />
          {t('创建副本', 'Duplicate')}
          <small>Ctrl+D</small>
        </button>
        <hr />
        <button
          onClick={run(() => {
            copy(sampleProperties(p, clip, at))
            tell(
              t(
                '已复制属性，右键目标片段选择粘贴',
                'Attributes copied. Right-click the target clip to paste.',
              ),
            )
          })}
        >
          <PaintRoller />
          {t('复制属性', 'Copy attributes')}
        </button>
        <button
          disabled={!source || items.every((c) => locked(p, c))}
          title={
            source
              ? t('来源 · ', 'Source · ') + source.label
              : t('请先在来源片段上复制属性', 'Copy attributes from a clip first')
          }
          onClick={() => setView('style')}
        >
          <ClipboardCheck />
          {t('选择性粘贴属性', 'Paste attributes')}
        </button>
        <hr />
        <button onClick={run(() => setRange('clip'))}>
          <SquareDashedMousePointer />
          {t('以所选片段设定区间', 'Set range to selection')}
          <small>X</small>
        </button>
        <button
          disabled={track.locked}
          onClick={run(() => choose(lane.filter((c) => c.start >= clip.start)))}
        >
          <ListChecks />
          {t('选中本轨此处及后续', 'Select to track end')}
        </button>
        <hr />
        <button disabled={!editable} onClick={run(() => edit('ripple'))}>
          <FoldHorizontal />
          {t('删除并合拢', 'Ripple delete')}
        </button>
        <button disabled={!editable} className="danger" onClick={run(() => edit('delete'))}>
          <Trash2 />
          {t('删除片段', 'Delete clip')}
          <small>Del</small>
        </button>
      </Context>
    )
  }
  return (
    <Context target={target} close={close}>
      <strong>
        {label} · {track.locked ? t('已锁定', 'Locked') : clipCount(lane.length)}
      </strong>
      {track.locked && (
        <button
          onClick={run(() =>
            commit({
              tracks: p.tracks.map((other) => (other === track ? { ...track, locked: false } : other)),
            }),
          )}
        >
          <LockKeyholeOpen />
          {t('解锁轨道', 'Unlock track')}
        </button>
      )}
      {gap && (
        <button
          onClick={run(() => {
            commit({ clips: gap.clips })
            seek(gap.left)
          })}
        >
          <FoldHorizontal />
          {t('合拢此间隙', 'Close gap')}
          <small>{+(gap.right - gap.left).toFixed(2)} s</small>
        </button>
      )}
      {time !== undefined && clipboard?.length === 1 && (
        <button
          disabled={
            track.locked ||
            !p.tracks.some((lane) => lane.id === clipboard[0].track && lane.kind === track.kind)
          }
          onClick={run(() => {
            const pasted = {
              ...clipboard[0],
              id: uid(),
              track: track.id,
              start: Math.max(0, frame(time)),
            }
            if (pasted.asset && !p.assets.some((a) => a.id === pasted.asset))
              return tell(t('原始素材已移除', 'The source media was removed'))
            commit({ clips: place(p.clips, pasted) }, pasted.id)
            seek(pasted.start)
          })}
        >
          <ClipboardPaste />
          {t('粘贴到此处', 'Paste here')}
        </button>
      )}
      <button disabled={track.locked} onClick={() => setView('rename')}>
        <PenLine />
        {t('重命名轨道', 'Rename track')}
      </button>
      <button disabled={track.locked || !lane.length} onClick={run(() => choose(lane))}>
        <ListChecks />
        {t('全选本轨片段', 'Select all clips on track')}
      </button>
      <button disabled={track.locked} onClick={run(() => change('duplicate'))}>
        <CopyPlus />
        {t('复制轨道', 'Duplicate track')}
      </button>
      <hr />
      <button disabled={!adjacentTrack(p.tracks, track, -1)} onClick={run(() => change('up'))}>
        <ArrowUp />
        {t('上移轨道', 'Move track up')}
      </button>
      <button disabled={!adjacentTrack(p.tracks, track, 1)} onClick={run(() => change('down'))}>
        <ArrowDown />
        {t('下移轨道', 'Move track down')}
      </button>
      <hr />
      <button
        disabled={track.locked || (last && !lane.length)}
        title={last ? t('每种类型至少保留一条轨道', 'Keep at least one track of each type') : undefined}
        className="danger"
        onClick={lane.length ? () => setView('remove') : run(() => change('remove'))}
      >
        <Trash2 />
        {last ? t('清空轨道', 'Clear track') : t('删除轨道', 'Delete track')}
      </button>
    </Context>
  )
}
