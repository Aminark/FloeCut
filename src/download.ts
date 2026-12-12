export function sanitizeDownloadName(name: string, fallback = 'floecut-export'): string {
  const cleaned = name
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  return cleaned || fallback
}

export function triggerDownload(href: string, filename: string): void {
  if (typeof document === 'undefined' || !document.body) return
  const a = document.createElement('a')
  a.rel = 'noopener'
  a.href = href
  a.download = sanitizeDownloadName(filename)
  a.style.display = 'none'
  // WebView2 can drop blob downloads from detached links.
  document.body.appendChild(a)
  try {
    a.click()
  } finally {
    a.remove()
  }
}
