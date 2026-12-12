import { t } from './i18n'
import { copyProject } from './backup'
import {
  blankProject,
  end,
  makeClip,
  type Asset,
  type Clip,
  type Look,
  type Motion,
  type Ratio,
} from './model'
import type { TransitionType } from './transitions'

interface Theme {
  name: string
  caption: string
  cover: string
  look: Look
  motion: Motion[]
  join: TransitionType
  dissolve: number
  seconds: number
  soundtrack: string
  title: Pick<Clip, 'font' | 'bold' | 'color' | 'size' | 'textMotion'>
}

export const themes: Theme[] = [
  {
    get name() {
      return t('海岸来信', 'Coastal Postcards')
    },
    caption: 'POSTCARDS',
    cover: 'coast',
    look: 'breeze',
    motion: ['zoom-in', 'pan-left', 'zoom-out', 'pan-right'],
    join: 'dissolve',
    dissolve: 0.7,
    seconds: 4,
    soundtrack: 'tide',
    title: { font: 'Yellowtail', bold: false, color: '#fff8dc', size: 138, textMotion: 'rise' },
  },
  {
    get name() {
      return t('街头节拍', 'Street Beat')
    },
    caption: 'ON THE MOVE',
    cover: 'road',
    look: 'vivid',
    motion: ['pan-right', 'zoom-in', 'pan-left'],
    join: 'push',
    dissolve: 0.32,
    seconds: 2,
    soundtrack: 'drift',
    title: { font: 'Manrope', bold: true, color: '#faff8e', size: 146, textMotion: 'slide' },
  },
  {
    get name() {
      return t('光影独白', 'Light and Shadow')
    },
    caption: 'MONOCHROME',
    cover: 'surf',
    look: 'mono',
    motion: ['zoom-out', 'zoom-in'],
    join: 'wipe',
    dissolve: 0.85,
    seconds: 5,
    soundtrack: 'dawn',
    title: { font: 'Georgia', bold: false, color: '#ffffff', size: 116, textMotion: 'typewriter' },
  },
]

export const maxShots = 30
export const usableShot = (a: Asset) =>
  a.kind === 'image' || (a.kind === 'video' && Number.isFinite(a.duration) && a.duration >= 1 / 30)
// Exact frame counts can round down in floating point (4.1 * 30 is just under 123).
const floorToFrame = (seconds: number) => Math.floor(seconds * 30 + 1e-7) / 30
export const shotLength = (a: Asset, seconds: number) =>
  a.kind === 'video' ? Math.min(seconds, floorToFrame(a.duration)) : seconds

export function moveShot(shots: Asset[], index: number, direction: -1 | 1) {
  const target = index + direction
  if (!shots[index] || !shots[target]) return shots
  const next = shots.slice()
  next.splice(target, 0, ...next.splice(index, 1))
  return next
}

interface Sequence {
  shots: Asset[]
  theme: Theme
  title: string
  ratio: Ratio
  seconds: number
  soundtrack?: Asset
  original: boolean
}

export function buildSequence(options: Sequence) {
  const { shots, theme, ratio, seconds, soundtrack, original } = options
  const title = options.title.trim()
  if (!shots.length || shots.length > maxShots || !shots.every(usableShot)) {
    throw new Error(
      t(`请选择 1 至 ${maxShots} 个可用的照片或视频`, `Select 1 to ${maxShots} usable photos or videos`),
    )
  }
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 6)
    throw new Error(t('请检查单镜时长', 'Check the shot duration'))
  const p = blankProject(title || theme.name)
  p.ratio = ratio
  p.assets = Array.from(new Map(shots.map((a) => [a.id, a])).values())
  let total = 0
  shots.forEach((a, i) => {
    const length = shotLength(a, seconds)
    const c = makeClip('main', total, length, {
      asset: a.id,
      look: theme.look,
      motion: theme.motion[i % theme.motion.length],
      volume: original ? 100 : 0,
      transition: i ? { type: theme.join, duration: Math.min(length / 3, theme.dissolve) } : undefined,
    })
    p.clips.push(c)
    total = end(c)
  })
  if (title) {
    const length = Math.min(4, total)
    const width = Array.from(title).reduce((sum, char) => sum + (/[a-z0-9 ]/i.test(char) ? 0.72 : 1), 0)
    p.clips.push(
      makeClip('titles', 0, length, {
        ...theme.title,
        text: title,
        caption: theme.caption,
        size: Math.min(theme.title.size, Math.floor(1100 / width)),
        y: -18,
        fadeOut: Math.min(0.4, length / 4),
        motionTime: Math.min(0.8, length / 2),
      }),
    )
  }
  if (soundtrack) {
    if (
      soundtrack.kind !== 'audio' ||
      !Number.isFinite(soundtrack.duration) ||
      soundtrack.duration < 2
    ) {
      throw new Error(t('请选择至少 2 秒的配乐', 'Choose a soundtrack at least 2 seconds long'))
    }
    p.assets.push(soundtrack)
    const loop = floorToFrame(soundtrack.duration)
    for (let start = 0; total - start >= 1 / 30 - 1e-7;) {
      const length = Math.min(loop, total - start)
      const c = makeClip('music', start, length, {
        asset: soundtrack.id,
        volume: original && shots.some((a) => a.kind === 'video') ? 32 : 72,
        fadeIn: Math.min(start === 0 ? 0.25 : 0.03, length / 4),
        fadeOut: Math.min(total - start <= loop + 1e-7 ? 1 : 0.03, length / 3),
      })
      p.clips.push(c)
      start = end(c)
    }
  }
  // 复用原文件，打开新项目时重新分配媒体地址，不引用旧项目内的临时 URL。
  return copyProject(p, theme.name === p.name ? t('短片', 'Montage') : theme.name)
}
