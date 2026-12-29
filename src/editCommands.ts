import { setRange } from './actions'
import { current, tell } from './editor'
import { t } from './i18n'

export interface EditCommand {
  shortcut?: string
  edit: () => void
}

// Finder and keyboard dispatch share these bindings. Titles are translated at render time.
export const editCommands: [string, string, string, EditCommand][] = [
  [
    '以所选片段设定区间',
    'Set range to selection',
    '入点出点 多选 mark in out',
    {
      shortcut: 'X',
      edit: () => setRange('clip'),
    },
  ],
  [
    '清除区间',
    'Clear range',
    '入点出点 clear in out',
    {
      shortcut: 'Shift+X',
      edit: () => setRange('clear'),
    },
  ],
]

export function editShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>) {
  const prefix = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.shiftKey ? 'Shift+' : '')
  const shortcut = prefix + e.key.toUpperCase()
  return editCommands.find(([, , , action]) => action.shortcut === shortcut)?.[3]
}

export function runEdit(action: EditCommand) {
  const { busy, exporting } = current()
  if (busy || exporting) return tell(t('请等待当前任务完成', 'Wait for the current task to finish.'))
  action.edit()
}
