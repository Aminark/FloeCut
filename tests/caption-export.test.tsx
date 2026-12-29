import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { CaptionExport } from '../src/Captions'
import { blankProject, makeClip } from '../src/model'
import { language, setLanguage } from '../src/i18n'

const locale = language()
afterEach(() => setLanguage(locale))

it('mirrors the video range by default and disables downloads when no cue overlaps', () => {
  setLanguage('en')
  const project = blankProject()
  project.clips.push(makeClip('titles', 1, 3, { text: 'Hi' }))
  project.range = { start: 0, end: 1 }
  const html = renderToStaticMarkup(<CaptionExport project={project} close={() => {}} />)
  expect(html).toContain('value="range" selected="">In to Out')
  expect(html).toContain('No captions here')
  expect(html).toContain('class="primary" disabled=""')
})

it('offers non-empty text tracks, preselects the chosen track and localizes download actions', () => {
  const project = blankProject()
  project.tracks.push({ id: 'dub', kind: 'text', locked: true, name: 'Subtitles' })
  project.clips.push(
    makeClip('titles', 0, 1, { text: 'Title' }),
    makeClip('dub', 6, 1, { text: 'Last' }),
    makeClip('dub', 1, 1, { text: 'First' }),
    makeClip('dub', 3, 1, { text: '  ' }),
    makeClip('main', 0, 3, { asset: 'coast', text: 'Ignore' }),
  )
  const view = <CaptionExport project={project} initialTrack="dub" close={() => {}} />
  setLanguage('zh')
  const zh = renderToStaticMarkup(view)
  expect(zh).toContain('共 2 条字幕')
  expect(zh).toContain('下载 SRT')
  expect(zh).toContain('纯文稿，无时间码 (.txt)')
  setLanguage('en')
  const en = renderToStaticMarkup(view)
  expect(en).toContain('2 captions')
  expect(en).toContain('Download SRT')
  expect(en).toContain('WebVTT (.vtt)')
  expect(en).toContain('Plain transcript, no timestamps (.txt)')
  expect(en).toContain('Copy SRT')
  expect(en).toContain('value="dub" selected="">Subtitles · First')
  expect(en).not.toContain('Ignore')
})
