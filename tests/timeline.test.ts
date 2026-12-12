import { afterEach, expect, it, vi } from 'vitest'
import { current, update } from '../src/editor'
import { followPointer } from '../src/Timeline'

const project = current().project

afterEach(() => {
  update({ project, exporting: false })
  vi.unstubAllGlobals()
})

function drag() {
  vi.stubGlobal('window', new EventTarget())
  const move = vi.fn()
  const done = vi.fn()
  followPointer(1, move, done)
  const send = (type: string, pointerId = 1) =>
    window.dispatchEvent(Object.assign(new Event(type), { pointerId }))
  send('pointermove')
  return { move, done, send }
}

it('拖动只跟随发起的指针，正常松开时仅提交一次', () => {
  const { move, done, send } = drag()
  send('pointermove', 2)
  send('pointerup', 2)
  expect(done).not.toHaveBeenCalled()
  send('pointerup')
  send('pointermove')
  send('pointerup')
  expect(move).toHaveBeenCalledTimes(1)
  expect(done.mock.calls).toEqual([[true]])
})

it.each(['删除片段', '开始导出', '指针取消', '窗口失焦'])('拖动途中%s时放弃原来的预览', (action) => {
  const { done, send } = drag()
  if (action === '删除片段') update({ project: { ...project, clips: [] } })
  if (action === '开始导出') update({ exporting: true })
  if (action === '指针取消') send('pointercancel')
  if (action === '窗口失焦') window.dispatchEvent(new Event('blur'))
  send('pointerup')
  expect(done.mock.calls).toEqual([[false]])
})
