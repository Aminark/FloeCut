import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CornerDownLeft, Search } from 'lucide-react'
import type { Tab } from './Library'
import type { DialogName } from './Dialogs'
import { editCommands, type EditCommand } from './editCommands'
import { t } from './i18n'
import { Modal } from './ui'
import './finder.css'

export interface PanelJump {
  tab: string
  section?: string
}
export type Target =
  | EditCommand
  | { library: Tab; beats?: boolean }
  | { dialog: DialogName }
  | { inspector: PanelJump; kind: 'visual' | 'sound' | 'title' }
  | { help: string }

type Topic = [string, string, string, Target]
const topics = (): Topic[] => [
  ['一键成片', 'Auto montage', '照片视频模板拼接相册旅行音乐 slideshow template', { dialog: 'montage' }],
  ['剪掉静音', 'Cut silence', '去停顿删除空白口播无人声 silence removal pauses', { library: 'rough' }],
  [
    '音乐卡点',
    'Sync to beats',
    '按拍排照片节拍标记分割重拍打点 bpm rhythm markers',
    { library: 'rough', beats: true },
  ],
  ['文稿配字幕', 'Time a script', '粘贴断句口播时间轴打点文字字幕 script captions', { library: 'text' }],
  [
    '本地听写',
    'Transcribe locally',
    '自动字幕 语音识别 whisper speech to text ASR',
    { library: 'text' },
  ],
  ['字幕翻译', 'Translate captions', '翻译 双语字幕 translate subtitles', { library: 'text' }],
  ['自动配音', 'Dub captions', '文字转语音 合成音轨 TTS voice dubbing', { library: 'text' }],
  [
    '局部马赛克',
    'Mosaic',
    '打码遮挡隐私模糊像素 pixelate redact blur',
    { inspector: { tab: 'crop', section: t('局部马赛克', 'Mosaic') }, kind: 'visual' },
  ],
  [
    '图形与标注',
    'Shapes and annotations',
    '背景箭头手绘高亮圈选贴图渐变序号 draw arrow background',
    { library: 'graphics' },
  ],
  [
    '素材预剪',
    'Trim media',
    '镜头切换场景识别替换插入覆盖预览画中画素材库收藏 pip scene detection source monitor trim replace',
    { library: 'media' },
  ],
  ['录屏', 'Screen recording', '视频录制共享屏幕电脑声音 capture screen', { library: 'media' }],
  [
    '配乐与旁白',
    'Music and voice-over',
    '录音麦克风分离音频提取声音原声波形wav microphone detach audio',
    { library: 'audio' },
  ],
  [
    '均衡与声像',
    'EQ and pan',
    '低切低频高频三段音效人声声音左右声道音量 equalizer highpass voice',
    { inspector: { tab: 'audio', section: t('均衡与声像', 'EQ and pan') }, kind: 'sound' },
  ],
  ['转场', 'Transitions', '合并镜头叠化闪白过渡 dissolve fade wipe', { library: 'transitions' }],
  [
    '导出视频或 GIF',
    'Export video or GIF',
    '无水印动图帧率画质保存下载mp4 webm 2K 4K 1440p 2160p export',
    { dialog: 'export' },
  ],
  [
    '调色',
    'Color adjustments',
    '亮度对比度饱和度色相模糊暗角 saturation brightness contrast',
    { inspector: { tab: 'color' }, kind: 'visual' },
  ],
  [
    '画面与关键帧',
    'Transform and keyframes',
    '位置缩放旋转翻转不透明度 size rotate zoom opacity',
    { inspector: { tab: 'visual' }, kind: 'visual' },
  ],
  [
    '模糊填充',
    'Blurred fill',
    '横屏竖屏背景构图黑边适配比例合成 portrait fit aspect ratio',
    { inspector: { tab: 'visual', section: t('合成', 'Compositing') }, kind: 'visual' },
  ],
  [
    '裁剪与抠像',
    'Crop and chroma key',
    '绿幕换背景蒙版移除颜色 mask green screen',
    { inspector: { tab: 'crop' }, kind: 'visual' },
  ],
  [
    '变速',
    'Speed',
    '快进慢动作快放倍速时长 rate duration slow motion',
    { inspector: { tab: 'speed' }, kind: 'sound' },
  ],
  [
    '文字与字幕',
    'Titles and captions',
    '字体字幕批量编辑导入样式 srt vtt font text',
    { library: 'text' },
  ],
  [
    '文字入场',
    'Text animation',
    '打字机浮入弹跳滑入动画 typewriter motion',
    { inspector: { tab: 'motion' }, kind: 'title' },
  ],
  ['贴纸', 'Stickers', '表情 emoji', { library: 'stickers' }],
  ['特效', 'Effects', '柔焦幻彩暗角', { library: 'effects' }],
  ['滤镜', 'Filters', '黑白鲜明复古 film black white', { library: 'filters' }],
  ['镜头动效', 'Camera motion', '渐近渐远淡入淡出移动 zoom pan fade', { library: 'motion' }],
  ['本机项目', 'Local projects', '打开示例草稿 demo drafts', { dialog: 'projects' }],
  ...editCommands,
  [
    '快捷键',
    'Keyboard shortcuts',
    '分割刀片删除合拢磁吸多选循环 split trim ripple delete loop',
    { dialog: 'keys' },
  ],
  [
    '复制与粘贴属性',
    'Copy and paste attributes',
    '批量格式刷样式调色同步 apply style',
    { help: 'attributes' },
  ],
  ['轨道管理', 'Manage tracks', '轨道删除重命名锁定静音排序 track order lock mute', { help: 'tracks' }],
  [
    '视频定格与截图',
    'Freeze and capture frames',
    '封面截图保存图片png still image snapshot',
    { help: 'still' },
  ],
  [
    '项目备份与恢复',
    'Back up and restore',
    '工程导入导出保存复制迁移下载 backup files',
    { help: 'backup' },
  ],
]

export function Finder({ close, go }: { close: () => void; go: (target: Target) => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const q = query.toLowerCase().trim().split(/\s+/)
  const matches = topics()
    .filter(([zh, en, words]) => q.every((part) => (zh + en + words).toLowerCase().includes(part)))
    .sort(
      (a, b) =>
        Number((b[0] + b[1]).toLowerCase().includes(q[0])) -
        Number((a[0] + a[1]).toLowerCase().includes(q[0])),
    )
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  return (
    <Modal title={t('找功能', 'Find a tool')} close={close}>
      <div className="finder">
        <div className="find-field">
          <Search />
          <input
            autoFocus
            placeholder={t('搜索打码、去停顿、画中画…', 'Search tools, e.g. crop or silence…')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !matches.length) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                go(matches[index][3])
              }
            }}
          />
          <kbd>Ctrl K</kbd>
        </div>
        <div ref={list} className="find-results">
          {matches.map(([zh, en, , target], i) => (
            <button key={en} className={i === index ? 'current' : ''} onClick={() => go(target)}>
              {t(zh, en)}
              <small>
                {'edit' in target
                  ? (target.shortcut ?? t('时间线', 'Timeline'))
                  : 'help' in target
                    ? t('查看指南', 'Guide')
                    : 'library' in target
                      ? t('素材工具', 'Library')
                      : 'inspector' in target
                        ? t('片段属性', 'Inspector')
                        : t('项目', 'Project')}
              </small>
              {'help' in target ? <ArrowUpRight /> : <CornerDownLeft />}
            </button>
          ))}
          {!matches.length && (
            <p>{t('没找到匹配的工具，试试更短的关键词。', 'No matches. Try a shorter keyword.')}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
