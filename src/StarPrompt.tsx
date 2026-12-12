import { Star, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { current } from './editor'
import { t } from './i18n'
import './star-prompt.css'

const repo = (import.meta.env.VITE_REPO_URL ?? '').trim()
const githubRepo = /^https:\/\/github\.com\/[a-z0-9][a-z0-9-]*\/(?!\.{1,2}\/?$)[\w.-]+\/?$/i
export const REPO_URL = githubRepo.test(repo)
  ? repo.replace(/\/$/, '')
  : 'https://github.com/Aminark/FloeCut'
export const STAR_PROMPT_EVENT = 'floecut:value-moment'

export function announceValueMoment() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(STAR_PROMPT_EVENT))
}
export { announceValueMoment as notifyValueMoment, announceValueMoment as notifyExportSuccess }

const key = 'floecut.starPrompt.done'
let shown = false

function alreadyShown() {
  if (shown) return true
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function remember() {
  shown = true
  try {
    localStorage.setItem(key, '1')
  } catch {
    // Still honor the choice across remounts in this tab.
  }
}

function blocked() {
  return (
    document.hidden ||
    document.fullscreenElement ||
    document.querySelector('dialog[open], [aria-modal="true"]') ||
    current().exporting ||
    current().busy
  )
}

export function StarPrompt() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (alreadyShown()) return
    let timer: number
    function schedule() {
      timer = window.setTimeout(() => {
        if (alreadyShown()) return
        // The export success dialog stays open until the user chooses Done.
        if (blocked()) return schedule()
        // An ignored card must not reappear after a page reload.
        remember()
        setOpen(true)
      }, 800)
    }
    window.addEventListener(STAR_PROMPT_EVENT, schedule, { once: true })
    return () => {
      window.removeEventListener(STAR_PROMPT_EVENT, schedule)
      window.clearTimeout(timer)
    }
  }, [])

  function dismiss() {
    remember()
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || blocked()) return
      event.stopPropagation() // Keep the editor's current selection.
      dismiss()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [open])

  if (!open) return null
  const title = t('浮剪帮你省了时间吗？', 'Did FloeCut save you time?')
  return (
    <section
      className="star-prompt"
      role="region"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === ' ') event.stopPropagation()
      }}
    >
      <h2>{title}</h2>
      <button className="tool" aria-label={t('关闭', 'Close')} onClick={dismiss}>
        <X aria-hidden="true" />
      </button>
      <p>
        {t(
          '一颗 Star 能帮更多人发现浮剪。仅提示这一次。',
          "A star helps others find FloeCut. We'll only ask once.",
        )}
      </p>
      <div className="star-actions">
        <a
          className="primary"
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={dismiss}
        >
          <Star aria-hidden="true" />
          {t('去 GitHub 点 Star', 'Star on GitHub')}
        </a>
        <button className="flat" onClick={dismiss}>
          {t('不了', 'No thanks')}
        </button>
      </div>
    </section>
  )
}
