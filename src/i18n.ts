export type Language = 'zh' | 'en'

const key = 'floecut.language'
function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(key)
    if (saved === 'zh' || saved === 'en') return saved
  } catch {
    // Private browsing may disable local storage.
  }
  return /^zh/i.test(globalThis.navigator?.language) ? 'zh' : 'en'
}

let active = initialLanguage()
export const language = () => active
export const t = (zh: string, en: string) => (active === 'zh' ? zh : en)

function updateDocument() {
  if (typeof document === 'undefined') return
  document.documentElement.lang = active === 'zh' ? 'zh-CN' : 'en'
  document.title = t('浮剪 FloeCut – 免费在线视频剪辑器', 'FloeCut – Free Online Video Editor')
}

export function setLanguage(next: Language) {
  active = next
  updateDocument()
  try {
    localStorage.setItem(key, active)
  } catch {
    // Keep the choice for this session.
  }
}

updateDocument()
