import { t } from './i18n'
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Plus, Trash2, Undo2 } from 'lucide-react'
import { commit, current, seek, tell, update, useEditor } from './editor'
import {
  drawGraphic,
  graphicFile,
  graphicLabel,
  panels,
  papers,
  placeGraphic,
  type Ink,
  type Page,
} from './graphicLayers'
import { importFile } from './media'
import { dimensions } from './model'
import { pause } from './player'
import { Numeric, Slider, Tool } from './ui'
import './graphics.css'

const swatches = ['#ffcc4c', '#ff615b', '#92e5ba', '#8dc9ff', '#b6a0ff', '#ffffff', '#171621']

function Sample({ ink }: { ink: Ink }) {
  const el = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => drawGraphic(el.current!, ink), [ink])
  return <canvas ref={el} width={144} height={96} aria-hidden="true" />
}

export function Graphics() {
  const names = [
    t('金黄色', 'Gold'),
    t('珊瑚色', 'Coral'),
    t('薄荷色', 'Mint'),
    t('天蓝色', 'Sky blue'),
    t('丁香色', 'Lilac'),
    t('白色', 'White'),
    t('黑色', 'Black'),
  ]
  const [page, setPage] = useState<Page>('标注')
  const [name, setName] = useState('箭头')
  const [color, setColor] = useState(swatches[0])
  const [width, setWidth] = useState(8)
  const [number, setNumber] = useState(1)
  const [filled, setFilled] = useState(true)
  const [lines, setLines] = useState<Ink['lines']>([])
  const [palette, setPalette] = useState(papers.纯色)
  const [saving, setSaving] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null)
  const busy = useEditor((s) => s.busy || s.exporting)
  const ratio = useEditor((s) => s.project.ratio)
  const background = page === '背景'
  const sketch = page === '手绘'
  const ink = { name, color, width, number, filled, lines, palette }
  const [w, h] = background || name === '聚光' ? dimensions(ratio, 216) : [480, 320]
  useLayoutEffect(() => drawGraphic(preview.current!, ink), [ink])

  function choose(next: string) {
    setName(next)
    if (Object.hasOwn(papers, next)) setPalette(papers[next as keyof typeof papers])
  }

  function draw(e: PointerEvent<HTMLCanvasElement>) {
    if (!sketch || e.button !== 0 || !e.isPrimary) return
    const canvas = e.currentTarget
    const rect = canvas.getBoundingClientRect()
    const point = (ev: MouseEvent) => ({
      x: ((ev.clientX - rect.left) / rect.width) * 240,
      y: ((ev.clientY - rect.top) / rect.height) * 160,
    })
    const line = [point(e.nativeEvent)]
    setLines([...lines, line.slice()])
    canvas.setPointerCapture(e.pointerId)
    canvas.onpointermove = (ev) => {
      if (ev.pointerId !== e.pointerId) return
      line.push(point(ev))
      drawGraphic(canvas, { ...ink, lines: [...lines, line] })
    }
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = null
      setLines([...lines, line])
    }
  }

  async function add() {
    if (saving || busy) return
    setSaving(true)
    pause()
    const { project, time } = current()
    try {
      const file = await graphicFile(ink, ratio)
      const asset = await importFile(file)
      const state = current()
      if (state.project !== project || state.exporting || state.busy) {
        URL.revokeObjectURL(asset.src)
        return tell(t('项目有变动，请重新添加图形', 'The project changed. Add the graphic again.'))
      }
      const { clip, changes } = placeGraphic(project, asset, name, time)
      commit(changes, clip.id)
      update({ group: [] })
      seek(time)
      if (name === '序号' && number < 99) setNumber(number + 1)
      tell(
        background
          ? t(
              '已添加底层背景，缩小上层画面即可露出背景',
              'Background added. Scale down the upper layer to reveal it.',
            )
          : t('已添加图层，拖动画面可调整位置', 'Layer added. Drag it in the preview to reposition.'),
      )
    } catch (e) {
      tell(e instanceof Error ? e.message : t('无法添加图形', 'Could not add the graphic'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="graphics">
      <div className="graphic-tabs">
        {(Object.keys(panels) as Page[]).map((key) => (
          <button
            key={key}
            aria-pressed={key === page}
            onClick={() => {
              if (page === key) return
              setPage(key)
              choose(panels[key][0])
            }}
          >
            {graphicLabel(key)}
          </button>
        ))}
      </div>
      {!sketch && (
        <div className="graphic-grid">
          {panels[page].map((option) => (
            <button key={option} aria-pressed={option === name} onClick={() => choose(option)}>
              <Sample
                ink={{
                  ...ink,
                  name: option,
                  width: 10,
                  palette:
                    background && option !== name ? papers[option as keyof typeof papers] : palette,
                }}
              />
              {graphicLabel(option)}
            </button>
          ))}
        </div>
      )}
      <div className={sketch ? 'graphic-canvas sketch' : 'graphic-canvas'}>
        <canvas
          ref={preview}
          width={w}
          height={h}
          aria-label={sketch ? t('手绘画板', 'Drawing pad') : graphicLabel(name) + t('预览', ' preview')}
          onPointerDown={draw}
        />
        {sketch && !lines.length && (
          <span>{t('在这里画箭头、笔迹或签名', 'Draw or sign here')}</span>
        )}
      </div>
      {sketch && (
        <div className="graphic-row">
          <span>{t('手绘画板', 'Drawing pad')}</span>
          <Tool
            title={t('撤销上一笔', 'Undo last stroke')}
            disabled={!lines.length}
            onClick={() => setLines(lines.slice(0, -1))}
          >
            <Undo2 />
          </Tool>
          <Tool
            title={t('清空画板', 'Clear drawing')}
            disabled={!lines.length}
            onClick={() => setLines([])}
          >
            <Trash2 />
          </Tool>
        </div>
      )}
      {background ? (
        <div className="graphic-row">
          <span>{t('背景配色', 'Palette')}</span>
          {palette.map((value, i) => (
            <input
              key={i}
              type="color"
              aria-label={t('背景色 ', 'Background color ') + (i + 1)}
              value={value}
              onChange={(e) => setPalette(palette.map((c, j) => (i === j ? e.target.value : c)))}
            />
          ))}
          <button className="flat" onClick={() => choose(name)}>
            {t('重置', 'Reset')}
          </button>
        </div>
      ) : (
        <div className="graphic-colors">
          {swatches.map((value, i) => (
            <button
              key={value}
              aria-label={names[i]}
              title={names[i]}
              aria-pressed={value === color}
              style={{ backgroundColor: value }}
              onClick={() => setColor(value)}
            />
          ))}
          <input
            type="color"
            aria-label={t('自定义图形颜色', 'Custom shape color')}
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
      )}
      {page === '形状' && (
        <div className="graphic-tabs">
          <button aria-pressed={filled} onClick={() => setFilled(true)}>
            {t('实心', 'Fill')}
          </button>
          <button aria-pressed={!filled} onClick={() => setFilled(false)}>
            {t('描边', 'Outline')}
          </button>
        </div>
      )}
      {name === '序号' ? (
        <div className="graphic-row">
          <span>{t('添加后递增', 'Increment after adding')}</span>
          <Numeric
            label={graphicLabel('序号')}
            min={1}
            max={99}
            value={number}
            onChange={(n) => setNumber(Math.round(n))}
          />
        </div>
      ) : (
        !background &&
        (page !== '形状' || !filled) && (
          <Slider label={t('线宽', 'Width')} min={1} max={18} value={width} onChange={setWidth} />
        )
      )}
      <button className="primary" disabled={saving || busy || (sketch && !lines.length)} onClick={add}>
        <Plus />
        {background ? t('添加背景', 'Add background') : t('添加图层', 'Add layer')}
      </button>
      <p>
        {background
          ? t(
              '从播放头铺到片尾，放在画面下方。',
              'Place a background beneath your clips from the playhead to the end.',
            )
          : t(
              '从播放头插入透明图片，可在预览区拖动位置。',
              'Add a transparent image at the playhead. Drag in the preview to reposition.',
            )}
      </p>
    </div>
  )
}
