import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setRange } from '../src/actions'
import { editShortcut, runEdit } from '../src/editCommands'
import { current, history, update } from '../src/editor'
import { language, setLanguage } from '../src/i18n'
import { blankProject, makeClip, type Clip } from '../src/model'

const initial = current()
const locale = language()
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  setLanguage('en')
})
afterEach(() => {
  update(initial, true)
  setLanguage(locale)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup(clips: Clip[], time = 0, selected = clips) {
  const project = { ...blankProject(), clips }
  update({ project, time, selection: selected[0]?.id ?? '', group: selected.slice(1).map((c) => c.id) })
  return project
}
function press(key: string, shiftKey = false, ctrlKey = false, metaKey = false) {
  const action = editShortcut({ key, shiftKey, ctrlKey, metaKey })
  expect(action).toBeDefined()
  runEdit(action!)
}

it('marks the exact span of the selection across tracks and gaps in one undo step', () => {
  const title = makeClip('titles', 5.015, 1.5)
  const shot = makeClip('main', 0.01, 2)
  const p = setup([title, shot, makeClip('music', 0, 60)], 5, [title, shot])
  press('x')
  expect(current().project.range).toEqual({ start: 0.01, end: 6.515 })
  expect(current().time).toBe(0.01)
  press('x')
  expect(current().undo).toEqual([p])
  press('X', true)
  expect(current().project.range).toBeUndefined()
  press('X', true)
  history()
  expect(current().project.range).toEqual({ start: 0.01, end: 6.515 })
})

it('does not add history for unchanged endpoints or edit during a background task', () => {
  setup([makeClip('main', 0, 3)], 1)
  setRange('start')
  setRange('start')
  update({ busy: true })
  press('x')
  expect(current().undo).toHaveLength(1)
  expect(current().project.range).toEqual({ start: 1 })
})

it('rejects an empty selection or a range shorter than one frame', () => {
  const p = setup([makeClip('titles', 1, 0.02)])
  press('x')
  expect(current().toast).toContain('one frame')
  setLanguage('zh')
  update({ selection: '' })
  press('x')
  expect(current().toast).toContain('选择片段')
  expect(current().project).toBe(p)
})
