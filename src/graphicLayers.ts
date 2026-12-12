import { t } from './i18n'
import { dimensions, duration, end, makeClip, uid, type Asset, type Project, type Track } from './model'

const paths = {
  箭头: 'M26 115 Q108 130 132 64 T212 43 M166 17 L212 43 L183 85',
  直箭头: 'M23 80 H216 M163 31 L216 80 L163 129',
  圈选: 'M181 37 C110 9 -3 66 28 113 C56 157 217 125 219 71 C222 11 78 19 40 68',
  划线: 'M22 83 Q128 52 215 71 Q106 78 56 103 Q118 90 182 98',
  取景框: 'M25 65 V25 H68 M172 25 H215 V65 M215 95 V135 H172 M68 135 H25 V95',
}
const shapes = {
  圆矩形: 'M50 25 H190 Q215 25 215 50 V110 Q215 135 190 135 H50 Q25 135 25 110 V50 Q25 25 50 25 Z',
  圆形: 'M180 80 A60 60 0 1 1 60 80 A60 60 0 1 1 180 80 Z',
  三角形: 'M120 16 L192 139 H48 Z',
  菱形: 'M120 16 L204 80 L120 144 L36 80 Z',
  星星: 'M120 12 L141 57 L191 63 L155 98 L165 146 L120 123 L75 146 L85 98 L49 63 L99 57 Z',
  星芒: 'M120 10 Q126 73 192 80 Q126 87 120 150 Q114 87 48 80 Q114 73 120 10 Z',
  爱心: 'M120 143 C-32 54 76 -22 120 47 C164 -22 272 54 120 143 Z',
  气泡: 'M52 20 H188 Q212 20 212 44 V98 Q212 119 188 119 H163 L183 145 L128 119 H52 Q28 119 28 98 V44 Q28 20 52 20 Z',
}
export const papers = {
  纯色: ['#a698f5'],
  朝霞: ['#ffb56b', '#ec6393', '#53299b'],
  冰海: ['#1c335e', '#128d96', '#bdffd1'],
  靛蓝: ['#161426', '#2a2298', '#9e95ff'],
  极光: ['#16173c', '#b378ff', '#27e4d3'],
  点阵: ['#1b1b2a', '#aba4df'],
  方格: ['#f6f0dd', '#308990'],
  斜纹: ['#ffdda8', '#ffad5f'],
}
export const panels = {
  标注: [...Object.keys(paths), '序号', '聚光', '手机框'],
  形状: Object.keys(shapes),
  手绘: ['手绘'],
  背景: Object.keys(papers),
}
export type Page = keyof typeof panels
const graphicNames = {
  标注: 'Markup',
  形状: 'Shapes',
  手绘: 'Draw',
  背景: 'Backdrop',
  箭头: 'Arrow',
  直箭头: 'Straight',
  圈选: 'Ring',
  划线: 'Underline',
  取景框: 'Frame',
  序号: 'Number',
  聚光: 'Spotlight',
  手机框: 'Phone',
  圆矩形: 'Rounded',
  圆形: 'Circle',
  三角形: 'Triangle',
  菱形: 'Diamond',
  星星: 'Star',
  星芒: 'Sparkle',
  爱心: 'Heart',
  气泡: 'Bubble',
  纯色: 'Solid',
  朝霞: 'Dawn',
  冰海: 'Ice',
  靛蓝: 'Indigo',
  极光: 'Aurora',
  点阵: 'Dots',
  方格: 'Grid',
  斜纹: 'Stripes',
} satisfies Record<
  Page | keyof typeof paths | keyof typeof shapes | keyof typeof papers | '序号' | '聚光' | '手机框',
  string
>
export const graphicLabel = (name: string) => t(name, graphicNames[name as keyof typeof graphicNames])

export interface Ink {
  name: string
  color: string
  width: number
  filled: boolean
  number: number
  lines: { x: number; y: number }[][]
  palette: string[]
}

type Context = CanvasRenderingContext2D

function paper(g: Context, name: string, colors: string[], width: number, height: number) {
  const [a, b, c] = colors
  if (name === '极光') {
    g.fillStyle = a
    g.fillRect(0, 0, width, height)
    for (const [i, color] of [b, c].entries()) {
      const x = width * (i ? 0.87 : 0.1)
      const y = height * (i ? 0.05 : 0.95)
      const grad = g.createRadialGradient(x, y, 0, x, y, Math.max(width, height) * 0.82)
      grad.addColorStop(0, color)
      grad.addColorStop(1, color + '00')
      g.fillStyle = grad
      g.fillRect(0, 0, width, height)
    }
    return
  }
  if (c) {
    const grad = g.createLinearGradient(0, height, width, 0)
    colors.forEach((color, i) => grad.addColorStop(i / 2, color))
    g.fillStyle = grad
  } else g.fillStyle = a
  g.fillRect(0, 0, width, height)
  if (colors.length !== 2) return
  const cell = Math.min(width, height) / 13
  g.strokeStyle = b
  g.fillStyle = b
  g.lineWidth = cell * (name === '斜纹' ? 0.24 : 0.03)
  g.globalAlpha = name === '方格' ? 0.36 : 0.75
  if (name === '点阵') {
    for (let x = cell / 2; x < width; x += cell)
      for (let y = cell / 2; y < height; y += cell) {
        g.beginPath()
        g.arc(x, y, cell / 13, 0, Math.PI * 2)
        g.fill()
      }
  } else {
    g.beginPath()
    for (let i = cell / 2; i < width + height; i += cell) {
      g.moveTo(i, 0)
      g.lineTo(name === '斜纹' ? i - height : i, height)
      if (name === '方格') {
        g.moveTo(0, i)
        g.lineTo(width, i)
      }
    }
    g.stroke()
  }
}

function symbol(g: Context, ink: Ink) {
  const { name, width, color, lines, filled } = ink
  g.strokeStyle = color
  g.fillStyle = color
  g.lineWidth = width
  g.lineJoin = 'round'
  g.lineCap = 'round'
  if (name === '手绘') {
    for (const line of lines) {
      const first = line[0]
      g.beginPath()
      g.moveTo(first.x, first.y)
      for (const point of line) g.lineTo(point.x, point.y)
      g.stroke()
    }
  } else if (name === '序号') {
    const [r, green, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    g.beginPath()
    g.arc(120, 80, 58, 0, 2 * Math.PI)
    g.fill()
    g.fillStyle = r * 0.299 + green * 0.587 + b * 0.114 > 145 ? '#1b1829' : '#fff'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = 'bold 66px sans-serif'
    g.fillText(String(ink.number), 120, 84, 99)
  } else if (name === '手机框') {
    g.beginPath()
    g.roundRect(84, 10, 72, 140, 12)
    g.lineWidth = width / 2
    g.stroke()
    g.beginPath()
    g.roundRect(108, 17, 24, 6, 3)
    g.fill()
  } else if (Object.hasOwn(paths, name)) {
    g.stroke(new Path2D(paths[name as keyof typeof paths]))
  } else {
    const shape = new Path2D(shapes[name as keyof typeof shapes])
    if (filled) g.fill(shape)
    else g.stroke(shape)
  }
}

// 缩略图、手绘编辑和最终素材共用同一组矢量路径。
export function drawGraphic(canvas: HTMLCanvasElement, ink: Ink, exporting = false) {
  const g = canvas.getContext('2d')!
  const { width: w, height: h } = canvas
  g.clearRect(0, 0, w, h)
  g.save()
  if (Object.hasOwn(papers, ink.name)) paper(g, ink.name, ink.palette, w, h)
  else if (ink.name === '聚光') {
    // 保留一圈画外暗部，在预览区把高亮拖到角落也能覆盖画布。
    const d = Math.min(w, h) / (exporting ? 2 : 1)
    g.fillStyle = '#09091caa'
    g.beginPath()
    g.rect(0, 0, w, h)
    g.moveTo(w / 2 + d / 4, h / 2)
    g.arc(w / 2, h / 2, d / 4, 0, Math.PI * 2)
    g.fill('evenodd')
    g.beginPath()
    g.arc(w / 2, h / 2, d / 4, 0, Math.PI * 2)
    g.strokeStyle = ink.color
    g.lineWidth = (ink.width * d) / 460
    g.stroke()
  } else {
    const scale = Math.min(w / (ink.name === '手机框' ? 90 : 240), h / 160)
    g.translate(w / 2 - 120 * scale, h / 2 - 80 * scale)
    g.scale(scale, scale)
    symbol(g, ink)
  }
  g.restore()
}

export async function graphicFile(ink: Ink, ratio: Project['ratio']) {
  const canvas = document.createElement('canvas')
  const full = Object.hasOwn(papers, ink.name) || ink.name === '聚光'
  const [w, h] = full ? dimensions(ratio, 1080) : ink.name === '手机框' ? [576, 1024] : [1440, 960]
  canvas.width = w
  canvas.height = h
  drawGraphic(canvas, ink, true)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(t('无法生成图片，请重试', 'Could not create the image. Try again.'))
  const label = graphicLabel(ink.name) + (ink.name === '序号' ? ' ' + ink.number : '')
  return new File([blob], label + '.png', { type: 'image/png' })
}

const scales: Record<string, number> = { 聚光: 200, 手机框: 100, 序号: 20 }

export function placeGraphic(p: Project, asset: Asset, name: string, start: number) {
  const background = Object.hasOwn(papers, name)
  const remains = duration(p) - start
  const available = remains < 1 / 30 ? asset.duration : remains
  const length = background ? available : Math.min(3, available)
  const lanes = p.tracks.filter((t) => t.kind === 'visual')
  const edge = background ? lanes.at(-1)! : lanes[0]
  const tracks = p.tracks.slice()
  let track: Track = edge
  if (
    lanes.length === 1 ||
    edge.locked ||
    edge.hidden ||
    p.clips.some((c) => c.track === edge.id && c.start < start + length && end(c) > start)
  ) {
    track = { id: uid(), kind: 'visual' }
    tracks.splice(tracks.indexOf(edge) + Number(background), 0, track)
  }
  const clip = makeClip(track.id, start, length, {
    asset: asset.id,
    fit: background || name === '聚光' ? 'cover' : 'contain',
    scale: background ? 100 : (scales[name] ?? 42),
  })
  return {
    clip,
    changes: { clips: [...p.clips, clip], assets: [asset, ...p.assets], tracks },
  }
}
