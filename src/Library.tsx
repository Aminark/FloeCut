import { useEffect, useRef, useState } from 'react'
import {
  Images,
  Music2,
  Type,
  Blend,
  Sticker,
  Search,
  Plus,
  LayoutGrid,
  List,
  Upload,
  Play,
  Pause,
  X,
  ChevronsRight,
  Trash2,
  LoaderCircle,
  Image as Picture,
  FileVideo2,
  AudioLines,
  GalleryHorizontalEnd,
  WandSparkles,
  Shapes,
  Clapperboard,
  SquarePlay,
  ArrowDownWideNarrow,
  Star,
} from 'lucide-react'
import { SourceViewer } from './SourceViewer'
import { RoughCut } from './RoughCut'
import { Graphics } from './Graphics'
import './source.css'
import { Transitions } from './TransitionPanel'
import { AudioTools } from './AudioTools'
import { ScreenRecorder } from './ScreenRecorder'
import { CaptionList } from './CaptionList'
import { ScriptCaptions } from './ScriptCaptions'
import { VoiceTools } from './VoiceTools'
import { effects, noEffect } from './effects'
import { looks, music, timecode, lookOptions, motions } from './model'
import { language, t } from './i18n'
import type { Asset, Clip } from './model'
import {
  commit,
  addMedia,
  addText,
  current,
  locked,
  patch,
  selected,
  tell,
  update,
  useEditor,
} from './editor'
import { importFile } from './media'
import { Tool, Wave } from './ui'
import { pause } from './player'
import { Captions, captionStyle } from './Captions'

const tabs = {
  media: Images,
  rough: Clapperboard,
  audio: Music2,
  text: Type,
  graphics: Shapes,
  stickers: Sticker,
  transitions: GalleryHorizontalEnd,
  effects: WandSparkles,
  filters: Blend,
  motion: ChevronsRight,
}
export type Tab = keyof typeof tabs
const templates = (): Partial<Clip>[] => [
  { text: t('添加标题', 'Add title') },
  { text: t('添加字幕', 'Add caption'), size: 42, y: 265, backing: true, bold: false },
  { text: 'California', caption: 'PACIFIC COAST', font: 'Mr Dafoe', size: 164, bold: false },
  { text: 'Wanderlust', font: 'Caveat', size: 136, color: '#ffe596' },
  { text: t('周末日记', 'Weekend journal'), size: 102, color: '#fbe5b0' },
  { text: 'Summer', font: 'Yellowtail', size: 148, bold: false },
]

export async function addFiles(files: File[], placeOnTimeline = false) {
  if (!files.length || current().busy) return
  const id = current().project.id
  update({ busy: true })
  pause()
  const added: Asset[] = [],
    errors: string[] = []
  try {
    for (const file of files) {
      try {
        added.push(await importFile(file))
      } catch (e) {
        errors.push(e instanceof Error ? e.message : t('无法导入 ', 'Could not import ') + file.name)
      }
    }
    if (current().project.id !== id) {
      added.forEach((a) => URL.revokeObjectURL(a.src))
      return
    }
    if (added.length) {
      commit({ assets: [...added, ...current().project.assets] })
      if (placeOnTimeline || !current().project.clips.length) {
        added.forEach((a) => addMedia(a))
        if (added.length > 1) update({ time: 0, selection: current().project.clips[0]?.id })
      } else
        tell(
          t(
            `已导入 ${added.length} 个素材，点击或拖入时间线使用`,
            `Imported ${added.length}. Click or drag media to the timeline.`,
          ),
        )
    }
    if (errors.length) tell(errors[0])
  } finally {
    update({ busy: false })
  }
}

function MusicList() {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [id, setId] = useState('')
  const busy = useEditor((s) => s.busy)
  const playing = useEditor((s) => s.playing || s.exporting || s.busy)
  useEffect(() => {
    if (playing) {
      audio.current?.pause()
      setId('')
    }
  }, [playing])
  useEffect(() => () => audio.current?.pause(), [])
  function listen(a: Asset) {
    audio.current?.pause()
    if (id === a.id) {
      setId('')
      return
    }
    pause()
    const el = new Audio(a.src)
    audio.current = el
    el.onended = () => setId('')
    el.play().catch(() => tell(t('无法试听音乐', 'Cannot preview this track')))
    setId(a.id)
  }
  return (
    <div className="sounds">
      {music.map((a, i) => (
        <div key={a.id} draggable onDragStart={(e) => e.dataTransfer.setData('asset', a.id)}>
          <Tool
            title={id === a.id ? t('暂停试听', 'Pause preview') : t('试听 ', 'Preview ') + a.name}
            disabled={busy}
            onClick={() => listen(a)}
          >
            {id === a.id ? <Pause /> : <Play />}
          </Tool>
          <div>
            <b>{a.name.split('.')[0]}</b>
            <small>
              {
                [
                  t('海岸轻电子', 'Coastal electronic'),
                  t('氛围钢琴', 'Ambient piano'),
                  t('律动电子', 'Electronic groove'),
                ][i]
              }{' '}
              · 00:24
            </small>
          </div>
          <Tool
            title={t('添加到音轨', 'Add to audio track')}
            onClick={() => {
              audio.current?.pause()
              setId('')
              addMedia(a)
            }}
          >
            <Plus />
          </Tool>
        </div>
      ))}
    </div>
  )
}

function Thumbnail({ a }: { a: Asset }) {
  const active = useEditor((s) => selected(s)?.asset === a.id)
  const [preview, setPreview] = useState(false)
  const open = () => {
    pause()
    setPreview(true)
  }
  const remove = () => {
    const p = current().project
    if (p.clips.some((c) => c.asset === a.id))
      return tell(
        t(
          '请先删除时间线上使用此素材的片段',
          'Remove all clips using this media from the timeline first',
        ),
      )
    commit({ assets: p.assets.filter((it) => it.id !== a.id) })
  }
  return (
    <div className={'asset ' + (active ? 'chosen' : '')}>
      <button
        className="asset-main"
        title={t('点击追加，右键预剪 · ', 'Click to append, right-click to trim · ') + a.name}
        onContextMenu={(e) => {
          e.preventDefault()
          open()
        }}
        draggable
        onDragStart={(e) => e.dataTransfer.setData('asset', a.id)}
        onClick={() => addMedia(a)}
      >
        <span className={'thumb ' + a.kind}>
          {a.thumb ? <img alt="" src={a.thumb} /> : <Wave asset={a} />}
          <span className="thumb-kind">
            {a.kind === 'audio' ? <AudioLines /> : a.kind === 'image' ? <Picture /> : <FileVideo2 />}
          </span>
          <span className="length">{timecode(a.duration, false)}</span>
          <span className="thumb-add">
            <Plus />
          </span>
        </span>
        <span className="asset-name">
          {a.favorite && <Star fill="currentColor" />}
          {a.name}
        </span>
      </button>
      <Tool title={t('预剪 · ', 'Trim source · ') + a.name} className="open-source" onClick={open}>
        <SquarePlay />
      </Tool>
      {preview && <SourceViewer asset={a} close={() => setPreview(false)} />}
      <Tool title={t('移出素材库', 'Remove from library')} className="asset-remove" onClick={remove}>
        <Trash2 />
      </Tool>
    </div>
  )
}

export function Library({
  tab,
  setTab,
  quick,
}: {
  tab: Tab
  setTab: (v: Tab) => void
  quick?: { beats: boolean }
}) {
  const project = useEditor((s) => s.project)
  const busy = useEditor((s) => s.busy)
  const clip = useEditor(selected)
  const input = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState<string>()
  const [list, setList] = useState(false)
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('import')
  const [over, setOver] = useState(false)
  const labels: Record<Tab, string> = {
    media: t('媒体', 'Media'),
    rough: t('快剪', 'Quick cut'),
    audio: t('音频', 'Audio'),
    text: t('文本', 'Text'),
    graphics: t('图形', 'Shapes'),
    stickers: t('贴纸', 'Stickers'),
    transitions: t('转场', 'Transitions'),
    effects: t('特效', 'Effects'),
    filters: t('滤镜', 'Filters'),
    motion: t('动效', 'Motion'),
  }
  const filters = {
    all: t('全部', 'All'),
    video: t('视频', 'Video'),
    image: t('图片', 'Images'),
    audio: labels.audio,
    favorite: t('收藏', 'Starred'),
  }
  const sorting: Record<string, string> = {
    import: t('导入顺序', 'Import order'),
    name: t('按名称', 'By name'),
    duration: t('时长优先', 'Longest first'),
  }
  const isLibrary = tab === 'media'
  const assets = project.assets.filter((a) =>
    isLibrary
      ? a.name.toLowerCase().includes(search?.toLowerCase() ?? '') &&
        (filter === 'all' || filter === a.kind || (filter === 'favorite' && a.favorite))
      : a.kind === 'audio' && a.file,
  )
  if (isLibrary && sort !== 'import')
    assets.sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, language(), { numeric: true })
        : b.duration - a.duration,
    )
  const preview =
    project.assets.find((a) => a.id === clip?.asset && a.kind !== 'audio')?.thumb || './demo/coast.webp'
  function effect(props: Partial<Clip>) {
    if (!clip || project.tracks.find((t) => t.id === clip.track)?.kind !== 'visual')
      return tell(t('请先选中视频或图片片段', 'Select a video or image clip first'))
    if (locked(project, clip)) return tell(t('轨道已锁定', 'Track is locked'))
    patch(props)
  }
  return (
    <>
      <nav className="rail" aria-label={t('素材工具', 'Media tools')}>
        {(Object.keys(tabs) as Tab[]).map((name) => {
          const Icon = tabs[name]
          return (
            <button key={name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>
              <Icon />
              {labels[name]}
            </button>
          )
        })}
      </nav>
      <aside
        className={'library ' + (over ? 'over' : '')}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setOver(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          if (e.dataTransfer.files.length) {
            setTab('media')
            addFiles([...e.dataTransfer.files])
          }
        }}
      >
        <header>
          {isLibrary && search !== undefined ? (
            <>
              <input
                className="search"
                autoFocus
                placeholder={t('搜索素材', 'Search media')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Tool title={t('关闭搜索', 'Close search')} onClick={() => setSearch(undefined)}>
                <X />
              </Tool>
            </>
          ) : (
            <>
              <h2>{isLibrary ? t('媒体库', 'Media library') : labels[tab]}</h2>
              {isLibrary && (
                <>
                  <Tool title={t('搜索素材', 'Search media')} onClick={() => setSearch('')}>
                    <Search />
                  </Tool>
                  <Tool
                    title={list ? t('网格视图', 'Grid view') : t('列表视图', 'List view')}
                    onClick={() => setList(!list)}
                  >
                    {list ? <LayoutGrid /> : <List />}
                  </Tool>
                </>
              )}
            </>
          )}
        </header>
        <div className="library-body" key={tab}>
          {(isLibrary || tab === 'audio') && (
            <>
              <input
                hidden
                ref={input}
                type="file"
                multiple
                accept={isLibrary ? 'video/*,image/*,audio/*' : 'audio/*'}
                onChange={(e) => {
                  addFiles([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
              <div className="media-imports">
                <button className="import" onClick={() => input.current?.click()} disabled={busy}>
                  {busy ? (
                    <>
                      <LoaderCircle className="spin" />
                      {t('处理中', 'Processing')}
                    </>
                  ) : (
                    <>
                      <Upload />
                      {isLibrary ? t('导入素材', 'Import media') : t('导入音频', 'Import audio')}
                    </>
                  )}
                </button>
                {isLibrary && <ScreenRecorder />}
              </div>
              {tab === 'audio' && <AudioTools />}
              {isLibrary && (
                <div className="asset-filters">
                  {Object.entries(filters).map(([id, label]) => (
                    <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                      {label}
                    </button>
                  ))}
                  <label title={t('素材排序', 'Sort media') + ' · ' + sorting[sort]}>
                    <ArrowDownWideNarrow />
                    <select
                      aria-label={t('素材排序', 'Sort media')}
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      {Object.entries(sorting).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {assets.length > 0 ? (
                <div className={'assets ' + (list ? 'list' : '')}>
                  {assets.map((a) => (
                    <Thumbnail key={a.id} a={a} />
                  ))}
                </div>
              ) : isLibrary ? (
                <p className="hint">
                  {filter === 'favorite'
                    ? t(
                        '打开素材旁的预剪按钮，点星号收藏素材',
                        'Open the trim view and click the star to save a favorite.',
                      )
                    : search || filter !== 'all'
                      ? t('未找到匹配的素材', 'No matching media')
                      : t(
                          '拖入视频、照片或音频开始剪辑',
                          'Drop videos, photos, or audio here to start editing.',
                        )}
                </p>
              ) : null}
              {tab === 'audio' && (
                <>
                  <h3>{t('内置配乐', 'Built-in music')}</h3>
                  <MusicList />
                </>
              )}
            </>
          )}
          {tab === 'graphics' && <Graphics />}
          {tab === 'rough' && <RoughCut quick={quick} />}
          {tab === 'text' && (
            <>
              <Captions />
              <VoiceTools />
              <ScriptCaptions />
              <CaptionList />
              <div className="templates">
                {templates().map((p) => (
                  <button
                    key={p.text}
                    style={{
                      fontFamily: p.font,
                      color: p.color,
                      fontWeight: p.bold === false ? 400 : 700,
                    }}
                    onClick={() => addText(p.backing ? { ...p, ...captionStyle() } : p)}
                  >
                    {p.text}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 'stickers' && (
            <div className="stickers">
              {Array.from('🌊🌞🌴✨💜🌈🦋🌻🍀🌙🍊🎧🚗🏝🔥🎬⭐🎈🍉🐳').map((text) => (
                <button key={text} onClick={() => addText({ text, size: 124, bold: false })}>
                  {text}
                </button>
              ))}
            </div>
          )}
          {tab === 'transitions' && <Transitions />}
          {tab === 'effects' && (
            <>
              <button className="import" onClick={() => effect(noEffect)}>
                {t('清除特效与滤镜', 'Clear effects and filters')}
              </button>
              <div className="looks">
                {Object.entries(effects()).map(([name, props]) => (
                  <button
                    key={name}
                    className={
                      clip &&
                      Object.entries({ ...noEffect, ...props }).every(
                        ([k, v]) => (clip[k as keyof Clip] ?? 0) === v,
                      )
                        ? 'picked'
                        : ''
                    }
                    onClick={() => effect({ ...noEffect, ...props })}
                  >
                    <span
                      className="effect-thumb"
                      style={{ boxShadow: props.vignette ? 'inset 0 0 36px #000' : 'none' }}
                    >
                      <img
                        alt=""
                        src={preview}
                        style={{
                          filter: [
                            looks[props.look ?? 'none'],
                            'blur(' + (props.blur ?? 0) * 0.55 + 'px)',
                            'hue-rotate(' + (props.hue ?? 0) + 'deg)',
                          ].join(' '),
                        }}
                      />
                    </span>
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 'filters' && (
            <div className="looks">
              {lookOptions.ids.map((look) => (
                <button
                  key={look}
                  className={clip?.look === look ? 'picked' : ''}
                  onClick={() => effect({ look })}
                >
                  <img style={{ filter: looks[look] }} src={preview} alt="" />
                  {lookOptions.label(look)}
                </button>
              ))}
            </div>
          )}
          {tab === 'motion' && (
            <>
              <h3>{t('镜头移动', 'Camera motion')}</h3>
              <div className="moves">
                {motions.ids.map((motion) => (
                  <button
                    className={clip?.motion === motion ? 'picked' : ''}
                    key={motion}
                    onClick={() => effect({ motion })}
                  >
                    {motions.label(motion)}
                  </button>
                ))}
              </div>
              <h3>{t('淡入淡出', 'Fades')}</h3>
              <div className="moves">
                {[
                  t('无', 'None'),
                  t('淡入', 'Fade in'),
                  t('淡出', 'Fade out'),
                  t('淡入淡出', 'Both'),
                ].map((name, i) => (
                  <button
                    key={name}
                    onClick={() => effect({ fadeIn: (i % 2) * 0.6, fadeOut: i > 1 ? 0.6 : 0 })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  )
}
