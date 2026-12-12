import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const { VITE_SITE_URL } = loadEnv(mode, '.')
  return {
    base: './',
    worker: { format: 'es' },
    plugins: [
      react(),
      {
        name: 'site-links',
        apply: 'build',
        transformIndexHtml(html) {
          if (!VITE_SITE_URL) return html
          const page = new URL(VITE_SITE_URL)
          if (!['http:', 'https:'].includes(page.protocol))
            throw new Error('VITE_SITE_URL 应为完整的网站地址')
          page.search = ''
          page.hash = ''
          if (!page.pathname.endsWith('/')) page.pathname += '/'
          return {
            html: html.replace(
              'content="./preview.jpg"',
              'content="' + new URL('preview.jpg', page).href + '"',
            ),
            tags: [
              { tag: 'link', attrs: { rel: 'canonical', href: page.href } },
              { tag: 'meta', attrs: { property: 'og:url', content: page.href } },
            ],
          }
        },
      },
    ],
  }
})
