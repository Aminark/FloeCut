import { useState } from 'react'
import { current, seek, useEditor } from './editor'
import { t } from './i18n'
import { duration, timecode } from './model'
import { parsePosition } from './timeInput'
import { Modal } from './ui'

export function TimeJump({ close }: { close: () => void }) {
  const [origin] = useState(() => current().time)
  const total = useEditor((s) => duration(s.project))
  const [value, setValue] = useState(() => timecode(origin))
  const target = parsePosition(value, origin, total)
  return (
    <Modal title={t('跳转到时间', 'Go to time')} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (target === undefined) return
          seek(target)
          close()
        }}
      >
        <label>
          {t('时间码或秒数', 'Timecode or seconds')}
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={target === undefined}
            aria-describedby="jump-hint"
          />
        </label>
        <p id="jump-hint">
          {t(
            '输入时:分:秒:帧（30 帧/秒）、01:25 或 5.5。用 +2 或 -3f 前进 2 秒或后退 3 帧。',
            'Enter hh:mm:ss:ff (30 fps), 01:25 or 5.5. Use +2 to skip two seconds or -3f to go back three frames.',
          )}
        </p>
        <p aria-live="polite">
          {target === undefined ? (
            <span className="danger">{t('请检查格式和时间范围', 'Check the format and range')}</span>
          ) : (
            timecode(target)
          )}{' '}
          / {timecode(total)}
        </p>
        <footer>
          <button type="button" className="secondary" onClick={close}>
            {t('取消', 'Cancel')}
          </button>
          <button className="primary" disabled={target === undefined}>
            {t('跳转', 'Go')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
