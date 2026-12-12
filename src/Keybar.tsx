import { t } from './i18n'
import { ChevronLeft, ChevronRight, Diamond, DiamondPlus, DiamondMinus, Trash2 } from 'lucide-react'
import { current, locked, patch, seek, selected, tell, update, useEditor } from './editor'
import { evaluateClip, insertKey, keyTime } from './keyframes'
import type { Easing } from './keyframes'
import type { Clip } from './model'
import { end } from './model'
import { Tool, Select } from './ui'

export function toggleKey() {
  const { project, time } = current()
  const c = selected(current())
  if (!c) return tell(t('请先选择片段', 'Select a clip first'))
  if (locked(project, c)) return tell(t('轨道已锁定', 'Track is locked'))
  const at = keyTime(c, time)
  const keys = c.keyframes ?? []
  const remaining = keys.filter((k) => k.time !== at)
  if (remaining.length === keys.length) {
    patch({ keyframes: insertKey(c, at) })
    if (!keys.length)
      tell(
        t(
          '已记录关键帧，移动播放头后调节属性会自动加帧',
          'Keyframe added. Move the playhead and adjust a property to add another.',
        ),
      )
  } else if (!remaining.length) clearKeys(c)
  else patch({ keyframes: remaining })
  if (time < c.start || time >= end(c)) jumpKey(c, at)
  else update({ playing: false })
}
function clearKeys(c: Clip) {
  const { x, y, scale, rotation, opacity, volume } = evaluateClip(c, current().time - c.start)
  patch({ x, y, scale, rotation, opacity, volume, keyframes: undefined })
}
export function jumpKey(c: Clip, t: number) {
  update({ selection: c.id })
  seek(c.start + Math.min(t, c.length - 0.00001))
}
export function Keybar({ c }: { c: Clip }) {
  const time = useEditor((s) => s.time)
  const at = keyTime(c, time)
  const keys = c.keyframes ?? []
  const here = keys.some((k) => k.time === at)
  const prev = keys.findLast((k) => k.time < at)
  const next = keys.find((k) => k.time > at)
  const name = here ? t('删除当前关键帧', 'Remove this keyframe') : t('添加关键帧', 'Add keyframe')
  return (
    <div className="keybar">
      <div>
        <button className={keys.length ? 'on' : ''} title={name + ' (K)'} onClick={toggleKey}>
          {here ? <DiamondMinus /> : keys.length ? <DiamondPlus /> : <Diamond />}
          {t('关键帧', 'Keyframes')}
          {keys.length > 0 && ' · ' + keys.length}
        </button>
        <div className="grow" />
        <Tool
          title={t('上一个关键帧', 'Previous keyframe')}
          disabled={!prev}
          onClick={() => prev && jumpKey(c, prev.time)}
        >
          <ChevronLeft />
        </Tool>
        <Tool title={name + ' (K)'} aria-pressed={here} onClick={toggleKey}>
          <Diamond fill={here ? 'currentColor' : 'none'} />
        </Tool>
        <Tool
          title={t('下一个关键帧', 'Next keyframe')}
          disabled={!next}
          onClick={() => next && jumpKey(c, next.time)}
        >
          <ChevronRight />
        </Tool>
      </div>
      {keys.length > 0 && (
        <div>
          <Select
            aria-label={t('关键帧插值', 'Keyframe interpolation')}
            value={c.easing ?? 'linear'}
            onChange={(e) => patch({ easing: e.target.value as Easing })}
          >
            <option value="linear">{t('线性', 'Linear')}</option>
            <option value="smooth">{t('缓入缓出', 'Ease in and out')}</option>
            <option value="hold">{t('保持', 'Hold')}</option>
          </Select>
          <Tool
            title={t('清空关键帧，保留当前值', 'Clear keyframes and keep current values')}
            onClick={() => clearKeys(c)}
          >
            <Trash2 />
          </Tool>
        </div>
      )}
    </div>
  )
}
