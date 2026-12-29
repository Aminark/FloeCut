import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialog } from '../src/Dialogs'
import { Finder } from '../src/Finder'
import { Inspector } from '../src/Inspector'
import { Library } from '../src/Library'
import { Monitor } from '../src/Monitor'
import { ProjectFiles } from '../src/ProjectFiles'
import { SourceViewer } from '../src/SourceViewer'
import { Timeline } from '../src/Timeline'
import { current, update } from '../src/editor'
import { language, setLanguage } from '../src/i18n'
import { sample } from '../src/model'

// SSR normally reads Zustand's initial snapshot, before the test selects a clip.
vi.mock('../src/editor', async (importOriginal) => {
  const editor = await importOriginal<typeof import('../src/editor')>()
  return {
    ...editor,
    useEditor: (select: (state: ReturnType<typeof current>) => unknown) => select(editor.current()),
  }
})

const initial = current()
const locale = language()
const noop = () => {}
beforeEach(() => {
  setLanguage('en')
  const project = sample()
  update({ project, selection: project.clips[0].id })
})
afterEach(() => {
  update(initial)
  setLanguage(locale)
})

function bilingual(element: ReactElement, zh: string, en: string) {
  setLanguage('zh')
  expect(renderToStaticMarkup(element)).toContain(zh)
  setLanguage('en')
  const markup = renderToStaticMarkup(element)
  expect(markup).toContain(en)
  // Source edit mode values are internal IDs, distinct from their option labels.
  expect(markup.replace(/<option value="[^"]*"/g, '').match(/\p{Script=Han}+/gu)).toBeNull()
}

it.each([
  ['media', '录屏', 'Record screen'],
  ['audio', '录制旁白', 'Voiceover'],
  ['rough', '检测静音', 'Detect silence'],
  ['text', '导入字幕', 'Import captions'],
  ['graphics', '箭头', 'Arrow'],
  ['stickers', '贴纸', 'Stickers'],
  ['transitions', '叠化', 'Dissolve'],
  ['effects', '清除特效与滤镜', 'Clear effects and filters'],
  ['filters', '海风', 'Breeze'],
  ['motion', '渐远', 'Zoom out'],
] as const)('translates the %s library panel', (tab, zh, en) => {
  bilingual(<Library tab={tab} setTab={noop} />, zh, en)
})

it.each([
  ['keys', '上一帧 / 下一帧', 'Previous / next frame'],
  ['new', '未命名项目', 'Untitled project'],
  ['rename', '重命名项目', 'Rename project'],
  ['projects', '本机项目', 'Local projects'],
  ['markers', '标记与章节', 'Markers and chapters'],
  ['export', '导出范围', 'Export range'],
  ['montage', '海岸来信', 'Coastal Postcards'],
] as const)('translates the %s dialog', (type, zh, en) => {
  bilingual(<Dialog type={type} close={noop} />, zh, en)
})

it('translates project actions, preview controls, timeline tooltips and source edits', () => {
  bilingual(<Finder close={noop} go={noop} />, '找功能', 'Find a tool')
  bilingual(<ProjectFiles close={noop} />, '从备份恢复', 'Restore backup')
  bilingual(<Monitor />, '视频预览', 'Video preview')
  bilingual(<Timeline showTransitions={noop} />, '编辑转场 · 叠化', 'Edit transition · Dissolve')
  const asset = { ...current().project.assets[0], kind: 'video' as const }
  bilingual(<SourceViewer asset={asset} close={noop} />, '检测镜头切换', 'Detect scenes')
})

it('offers only named chapters alongside the original selection in the export dialog', () => {
  update({
    project: {
      ...current().project,
      range: { start: 1, end: 2 },
      markers: [0, 1, 4],
      markerLabels: { 0: 'Intro', 4: 'Coast' },
    },
  })
  const dialog = <Dialog type="export" close={noop} />
  bilingual(dialog, '按章节导出', 'Export a chapter')
  const markup = renderToStaticMarkup(dialog)
  expect(markup).toContain('1. Intro')
  expect(markup).toContain('2. Coast')
  expect(markup).not.toContain('chapter-1"')
  expect(markup).toContain('value="range" selected')
})

it('translates the inspector as the selection changes, preserving project content', () => {
  const { project } = current()
  bilingual(<Inspector />, '添加关键帧', 'Add keyframe')
  update({ selection: project.clips.find((clip) => !clip.asset)!.id })
  bilingual(<Inspector />, '导入本地字体', 'Import local font')
  update({ selection: project.clips.find((clip) => clip.track === 'music')!.id })
  bilingual(<Inspector />, '峰值标准化', 'Normalize')
  update({ selection: '' })
  bilingual(<Inspector />, '项目设置', 'Project settings')
  expect(current().project).toBe(project)
})
