import { language, setLanguage, t } from './i18n'
import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import {
  Keyboard,
  Search,
  ChevronDown,
  CircleHelp,
  Star,
  Upload,
  FilePlus2,
  Film,
  FolderOpen,
  PenLine,
  CloudCheck,
  CloudOff,
  LoaderCircle,
  Check,
  PanelRight,
  Images,
  Rows2,
} from 'lucide-react'
import {
  current,
  edit,
  history,
  init,
  mark,
  save,
  seek,
  selected,
  selectAll,
  tell,
  update,
  useEditor,
} from './editor'
import { Library } from './Library'
import { Finder, type Target, type PanelJump } from './Finder'
import { editShortcut, runEdit } from './editCommands'
import { inside, uid } from './model'
import type { Tab } from './Library'
import { Monitor } from './Monitor'
import { Inspector } from './Inspector'
import { ProjectFiles } from './ProjectFiles'
import { toggleKey } from './Keybar'
import { copyClip, pasteClip, setRange, splitAll, toggleLoop, snapshot, freeze } from './actions'
import { Timeline, shortcutsBlocked } from './Timeline'
import { Popup, Tool } from './ui'
import { pause, playPause } from './player'
import { Dialog } from './Dialogs'
import { REPO_URL, StarPrompt } from './StarPrompt'
import type { DialogName } from './Dialogs'
import '@fontsource/manrope/latin-500.css'
import '@fontsource/manrope/latin-700.css'
import '@fontsource/manrope/latin-800.css'
import '@fontsource/mr-dafoe/latin-400.css'
import '@fontsource/caveat/latin-400.css'
import '@fontsource/yellowtail/latin-400.css'
import './style.css'
import './studio.css'

function Header({
  find,
  open,
  toggleLanguage,
}: {
  open: (v: DialogName) => void
  toggleLanguage: () => void
  find: () => void
}) {
  const [menu, setMenu] = useState(false)
  const name = useEditor((s) => s.project.name)
  const empty = useEditor((s) => !s.project.clips.length)
  const state = useEditor((s) => s.saveState),
    busy = useEditor((s) => s.busy)
  const switchLabel = t('切换为英文', 'Switch to Chinese')
  const show = (v: DialogName) => {
    setMenu(false)
    open(v)
  }
  return (
    <header className="top">
      <div className="brand" title={t('浮剪 FloeCut', 'FloeCut')}>
        <img src="./floe.svg" alt="" />
        FloeCut
      </div>
      <i />
      <div className="file-menu">
        <button className="name" onClick={() => setMenu(!menu)}>
          <span>{name}</span>
          <ChevronDown />
        </button>
        {menu && (
          <Popup close={() => setMenu(false)}>
            <button
              onClick={() => {
                setMenu(false)
                find()
              }}
            >
              <Search />
              {t('找功能', 'Find a tool')}
            </button>
            <button disabled={busy} onClick={() => show('new')}>
              <FilePlus2 />
              {t('新建空白项目', 'New blank project')}
            </button>
            <button disabled={busy} onClick={() => show('montage')}>
              <Film />
              {t('一键成片', 'Auto montage')}
            </button>
            <button disabled={busy} onClick={() => show('projects')}>
              <FolderOpen />
              {t('本机项目', 'Local projects')}
            </button>
            <button onClick={() => show('rename')}>
              <PenLine />
              {t('重命名', 'Rename')}
            </button>
            <button
              onClick={() => {
                save(true)
                setMenu(false)
              }}
            >
              <Check />
              {t('保存到本机', 'Save locally')}
            </button>
            <ProjectFiles close={() => setMenu(false)} />
          </Popup>
        )}
      </div>
      <button
        className={'save ' + (state === 'failed' ? 'danger' : '')}
        onClick={() => save(true)}
        title={t(
          '保存在此浏览器，清除站点数据将丢失项目',
          'Saved in this browser. Clearing site data will delete your projects.',
        )}
      >
        {state === 'saved' ? (
          <>
            <CloudCheck />
            <span>{t('已保存到本机', 'Saved locally')}</span>
          </>
        ) : state === 'failed' ? (
          <>
            <CloudOff />
            {t('保存失败，重试', 'Save failed. Retry')}
          </>
        ) : (
          <>
            <LoaderCircle className="spin" />
            {t('保存中', 'Saving')}
          </>
        )}
      </button>
      <div className="grow" />
      <Tool className="find-open" title={t('找功能 (Ctrl+K)', 'Find a tool (Ctrl+K)')} onClick={find}>
        <Search />
        <span>{t('找功能', 'Find a tool')}</span>
      </Tool>
      <button className="create" disabled={busy} onClick={() => open('montage')}>
        <Film />
        {t('一键成片', 'Auto montage')}
      </button>
      <button className="create" disabled={busy} onClick={() => open('new')}>
        <FilePlus2 />
        {t('新建项目', 'New project')}
      </button>
      <button className="language" onClick={toggleLanguage} title={switchLabel} aria-label={switchLabel}>
        <span>中</span> / <span>EN</span>
      </button>
      <Tool title={t('键盘快捷键', 'Keyboard shortcuts')} onClick={() => open('keys')}>
        <Keyboard />
      </Tool>
      <a
        className="tool"
        aria-label={t('使用指南', 'User guide')}
        title={t('使用指南', 'User guide')}
        href="./guide.html"
        target="_blank"
        rel="noopener"
      >
        <CircleHelp />
      </a>
      <a
        className="tool repo-link"
        aria-label={t('在 GitHub 上查看浮剪', 'View FloeCut on GitHub')}
        title={t('在 GitHub 上查看浮剪', 'View FloeCut on GitHub')}
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Star aria-hidden="true" />
      </a>
      <i />
      <button className="primary export" onClick={() => open('export')} disabled={empty || busy}>
        <Upload />
        {t('导出', 'Export')}
      </button>
    </header>
  )
}

function App() {
  const [dialog, setDialog] = useState<DialogName>()
  const [tab, setTab] = useState<Tab>('media')
  const [finding, setFinding] = useState(false)
  const [jump, setJump] = useState<PanelJump & { id: string; project: string }>()
  const [quick, setQuick] = useState<{ beats: boolean }>()
  function find() {
    pause()
    setFinding(true)
  }
  function go(target: Target) {
    setFinding(false)
    const state = current()
    if ('edit' in target) {
      runEdit(target)
    } else if ('help' in target) {
      window.open('./guide.html#' + target.help, '_blank', 'noopener')
    } else if ('dialog' in target) {
      if (state.busy) return tell(t('请等待当前任务完成', 'Wait for the current task to finish.'))
      if (target.dialog === 'export' && !state.project.clips.length)
        return tell(t('请先添加时间线片段', 'Add clips to the timeline first.'))
      open(target.dialog)
    } else if ('library' in target) {
      setMobile('library')
      setTab(target.library)
      if (target.library === 'rough') setQuick({ beats: !!target.beats })
      if (target.library === 'media')
        tell(
          t(
            '点击素材名旁的播放图标预剪，或点击上方录屏',
            'Trim using the icon beside a file name, or record the screen.',
          ),
        )
    } else {
      const choices = state.project.clips.filter((c) => {
        const source = state.project.assets.find((a) => a.id === c.asset)
        return target.kind === 'title'
          ? !source
          : target.kind === 'sound'
            ? source?.kind === 'audio' || source?.kind === 'video'
            : source?.kind === 'image' || source?.kind === 'video'
      })
      const clip =
        choices.find((c) => c === selected(state)) ??
        choices.find((c) => inside(c, state.time)) ??
        choices[0]
      if (!clip)
        return tell(
          target.kind === 'sound'
            ? t('请先添加音频或视频', 'Add audio or video first.')
            : target.kind === 'title'
              ? t('请先添加文字', 'Add text first.')
              : t('请先添加图片或视频', 'Add an image or video first.'),
        )
      update({ selection: clip.id, group: [] })
      if (!inside(clip, state.time)) seek(clip.start)
      setJump({ ...target.inspector, id: uid(), project: state.project.id })
      setMobile('inspector')
    }
  }
  const [locale, setLocale] = useState(language)
  function toggleLanguage() {
    const next = locale === 'zh' ? 'en' : 'zh'
    setLanguage(next)
    setLocale(next)
    update({ toast: '' })
  }
  const [mobile, setMobile] = useState('edit')
  const id = useEditor((s) => s.project.id)
  const toast = useEditor((s) => s.toast)
  function open(v: DialogName) {
    pause()
    setDialog(v)
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || shortcutsBlocked(e) || e.altKey) return
      const key = e.key.toLowerCase()
      const command = editShortcut(e)
      if (command) {
        if (!e.repeat) runEdit(command)
      } else if (e.ctrlKey || e.metaKey) {
        if (key === 's') save(true)
        else if (key === 'k') find()
        else if (key === 'z') history(e.shiftKey)
        else if (key === 'y') history(true)
        else if (key === 'd') edit('duplicate')
        else if (key === 'c' && !window.getSelection()?.toString()) copyClip()
        else if (key === 'v') pasteClip()
        else if (key === 'a') selectAll()
        else if (key === 'e' && current().project.clips.length && !current().busy) open('export')
        else return
      } else {
        if (key === ' ') playPause()
        else if (key === 's') e.shiftKey ? splitAll() : edit('split')
        else if (key === 'k') toggleKey()
        else if (key === 'i') setRange('start')
        else if (key === 'o') setRange('end')
        else if (key === 'l') toggleLoop()
        else if (key === 'f' && e.shiftKey) freeze()
        else if (key === 'p' && e.shiftKey) snapshot()
        else if (key === 'm') mark()
        else if (key === 'arrowleft' || key === 'arrowright')
          seek(current().time + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30))
        else if (key === 'delete' || key === 'backspace') edit(e.shiftKey ? 'ripple' : 'delete')
        else if (key === 'home') seek(0)
        else if (key === 'end') seek(Infinity)
        else if (key === 'escape') update({ selection: '' })
        else return
      }
      e.preventDefault()
    }
    const drop = (e: DragEvent) => e.preventDefault()
    window.addEventListener('keydown', handle)
    window.addEventListener('drop', drop)
    window.addEventListener('dragover', drop)
    return () => {
      window.removeEventListener('keydown', handle)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragover', drop)
    }
  }, [])
  return (
    <div className="app" data-mobile={mobile}>
      <Header open={open} toggleLanguage={toggleLanguage} find={find} />
      <div className="workspace">
        <Library key={'library-' + id} tab={tab} setTab={setTab} quick={quick} />
        <Monitor />
        <Inspector key={id + (jump?.id ?? '')} jump={jump?.project === id ? jump : undefined} />
      </div>
      <Timeline
        key={id}
        showMarkers={() => open('markers')}
        showTransitions={() => {
          setTab('transitions')
          setMobile('library')
        }}
      />
      <footer className="mobile-tabs">
        {['library', 'edit', 'inspector'].map((name, i) => {
          const Icon = [Images, Rows2, PanelRight][i]
          return (
            <button className={mobile === name ? 'on' : ''} key={name} onClick={() => setMobile(name)}>
              <Icon />
              {[t('素材', 'Library'), t('剪辑', 'Edit'), t('属性', 'Inspector')][i]}
            </button>
          )
        })}
      </footer>
      {dialog && <Dialog type={dialog} close={() => setDialog(undefined)} />}
      {finding && <Finder close={() => setFinding(false)} go={go} />}
      <StarPrompt />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
const root = document.getElementById('root')!
init(() => {
  root.textContent = t(
    '请关闭其他浮剪标签页，以完成本机项目升级。',
    'Close other FloeCut tabs to finish upgrading your local projects.',
  )
}).then(() => createRoot(root).render(<App />))
