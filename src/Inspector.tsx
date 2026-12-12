import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ChevronDown,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  LockKeyhole,
  Upload,
} from 'lucide-react'
import { beginEdit, commit, finishEdit, importFont, locked, patch, selected, useEditor } from './editor'
import { fonts, lookOptions, masks, motions, ratios, textMotions } from './model'
import { t } from './i18n'
import type { Clip, Motion, Ratio } from './model'
import { Numeric, Select, Slider, Tool } from './ui'
import { Keybar } from './Keybar'
import { evaluateClip } from './keyframes'
import { blends, uncropped } from './effects'
import { AudioActions } from './AudioTools'
import { neutralSound } from './player'

function Section({
  title,
  reset,
  children,
}: {
  title: string
  reset?: Partial<Clip>
  children: ReactNode
}) {
  const [open, setOpen] = useState(true)
  return (
    <section className="section" data-section={title}>
      <header>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown className={open ? '' : 'fold'} />
          {title}
        </button>
        {reset && (
          <Tool title={t('重置', 'Reset ') + title} onClick={() => patch(reset)}>
            <RotateCcw />
          </Tool>
        )}
      </header>
      {open && <div className="props">{children}</div>}
    </section>
  )
}

function Fades({ c }: { c: Clip }) {
  return (
    <Section title={t('淡入淡出', 'Fades')} reset={{ fadeIn: 0, fadeOut: 0 }}>
      <Slider
        label={t('淡入', 'Fade in')}
        unit="s"
        min={0}
        max={c.length}
        value={c.fadeIn}
        step={0.1}
        onChange={(fadeIn) => patch({ fadeIn })}
      />
      <Slider
        label={t('淡出', 'Fade out')}
        unit="s"
        min={0}
        max={c.length}
        value={c.fadeOut}
        step={0.1}
        onChange={(fadeOut) => patch({ fadeOut })}
      />
    </Section>
  )
}

function Transform({ c }: { c: Clip }) {
  const rotate = (n: number) => patch({ rotation: (c.rotation + n) % 360 })
  return (
    <>
      <Section
        title={t('变换', 'Transform')}
        reset={{ scale: 100, x: 0, y: 0, rotation: 0, flipX: false, flipY: false, fit: 'cover' }}
      >
        <Slider
          label={t('缩放', 'Scale')}
          value={c.scale}
          unit="%"
          min={1}
          max={300}
          onChange={(scale) => patch({ scale })}
        />
        <div className="prop">
          <span>{t('位置', 'Position')}</span>
          <Numeric
            prefix="X"
            label={t('水平位置', 'Horizontal position')}
            value={c.x}
            min={-2500}
            max={2500}
            onChange={(x) => patch({ x })}
          />
          <Numeric
            prefix="Y"
            label={t('垂直位置', 'Vertical position')}
            value={c.y}
            min={-3000}
            max={3000}
            onChange={(y) => patch({ y })}
          />
        </div>
        <div className="prop">
          <span>{t('旋转', 'Rotation')}</span>
          <Numeric
            label={t('旋转', 'Rotation')}
            unit="°"
            min={-360}
            max={360}
            value={c.rotation}
            onChange={(rotation) => patch({ rotation })}
          />
          <div className="pair">
            <Tool title={t('逆时针旋转 90°', 'Rotate 90° counterclockwise')} onClick={() => rotate(-90)}>
              <RotateCcw />
            </Tool>
            <Tool title={t('顺时针旋转 90°', 'Rotate 90° clockwise')} onClick={() => rotate(90)}>
              <RotateCw />
            </Tool>
          </div>
        </div>
        <div className="prop">
          <span>{t('翻转', 'Flip')}</span>
          <Tool
            className="flat"
            title={t('水平翻转', 'Flip horizontally')}
            aria-pressed={c.flipX}
            onClick={() => patch({ flipX: !c.flipX })}
          >
            <FlipHorizontal2 />
          </Tool>
          <Tool
            className="flat"
            title={t('垂直翻转', 'Flip vertically')}
            aria-pressed={c.flipY}
            onClick={() => patch({ flipY: !c.flipY })}
          >
            <FlipVertical2 />
          </Tool>
        </div>
      </Section>
      <Section
        title={t('合成', 'Compositing')}
        reset={{ fit: 'cover', opacity: 100, blend: 'source-over', backdrop: false }}
      >
        {c.asset && (
          <div className="prop">
            <span>{t('适配', 'Fit')}</span>
            <Select
              aria-label={t('画面适配', 'Frame fit')}
              value={c.fit}
              onChange={(e) => patch({ fit: e.target.value as Clip['fit'], backdrop: false })}
            >
              <option value="cover">{t('填充画布', 'Fill canvas')}</option>
              <option value="contain">{t('完整显示', 'Fit to canvas')}</option>
            </Select>
          </div>
        )}
        {c.asset && (
          <div className="prop">
            <span>{t('背景', 'Backdrop')}</span>
            <button
              className="flat"
              aria-pressed={!!c.backdrop}
              onClick={() => patch({ backdrop: !c.backdrop, fit: 'contain' })}
            >
              {t('模糊填充', 'Blurred fill')}
            </button>
          </div>
        )}
        <Slider
          label={t('不透明度', 'Opacity')}
          unit="%"
          min={0}
          max={100}
          value={c.opacity}
          onChange={(opacity) => patch({ opacity })}
        />
        {c.asset && (
          <div className="prop">
            <span>{t('混合模式', 'Blend mode')}</span>
            <Select
              aria-label={t('混合模式', 'Blend mode')}
              value={c.blend ?? 'source-over'}
              onChange={(e) => patch({ blend: e.target.value as Clip['blend'] })}
            >
              {Object.entries(blends()).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </Section>
    </>
  )
}

function MediaControls({ c }: { c: Clip }) {
  const crop = c.crop ?? uncropped
  const area = c.mosaic
  return (
    <>
      <Section title={t('裁剪与蒙版', 'Crop and mask')} reset={{ crop: undefined, mask: 'none' }}>
        <div className="prop">
          <span>{t('蒙版', 'Mask')}</span>
          <Select
            aria-label={t('蒙版', 'Mask')}
            value={c.mask ?? 'none'}
            onChange={(e) => patch({ mask: e.target.value as Clip['mask'] })}
          >
            {masks.ids.map((name) => (
              <option key={name} value={name}>
                {masks.label(name)}
              </option>
            ))}
          </Select>
        </div>
        {(['left', 'right', 'top', 'bottom'] as const).map((side, i) => (
          <Slider
            key={side}
            label={
              [
                t('左裁剪', 'Crop left'),
                t('右裁剪', 'Crop right'),
                t('上裁剪', 'Crop top'),
                t('下裁剪', 'Crop bottom'),
              ][i]
            }
            unit="%"
            min={0}
            max={95 - crop[(['right', 'left', 'bottom', 'top'] as const)[i]]}
            value={crop[side]}
            onChange={(n) => patch({ crop: { ...crop, [side]: n } })}
          />
        ))}
      </Section>
      <Section title={t('色度抠像', 'Chroma key')} reset={{ chroma: undefined, tolerance: 35 }}>
        <div className="prop">
          <button
            className="flat"
            aria-pressed={!!c.chroma}
            onClick={() => patch({ chroma: c.chroma ? undefined : '#00ff00' })}
          >
            {c.chroma ? t('关闭抠像', 'Disable key') : t('启用抠像', 'Enable key')}
          </button>
          <input
            type="color"
            aria-label={t('移除颜色', 'Color to remove')}
            value={c.chroma ?? '#00ff00'}
            onChange={(e) => patch({ chroma: e.target.value })}
          />
        </div>
        {c.chroma && (
          <Slider
            label={t('容差', 'Tolerance')}
            min={0}
            max={100}
            value={c.tolerance ?? 35}
            onChange={(tolerance) => patch({ tolerance })}
          />
        )}
      </Section>
      <Section title={t('局部马赛克', 'Mosaic')} reset={{ mosaic: undefined }}>
        <button
          className="flat"
          aria-pressed={!!area}
          onClick={() =>
            patch({ mosaic: area ? undefined : { left: 30, top: 30, width: 40, height: 40, block: 24 } })
          }
        >
          {area ? t('移除马赛克', 'Remove mosaic') : t('添加马赛克', 'Add mosaic')}
        </button>
        {area && (
          <>
            <Slider
              label={t('左侧位置', 'Left')}
              min={0}
              max={100 - area.width}
              value={area.left}
              unit="%"
              onChange={(left) => patch({ mosaic: { ...area, left } })}
            />
            <Slider
              label={t('顶部位置', 'Top')}
              min={0}
              max={100 - area.height}
              value={area.top}
              unit="%"
              onChange={(top) => patch({ mosaic: { ...area, top } })}
            />
            <Slider
              label={t('区域宽度', 'Width')}
              min={1}
              max={100}
              value={area.width}
              unit="%"
              onChange={(width) =>
                patch({ mosaic: { ...area, width, left: Math.min(area.left, 100 - width) } })
              }
            />
            <Slider
              label={t('区域高度', 'Height')}
              min={1}
              max={100}
              value={area.height}
              unit="%"
              onChange={(height) =>
                patch({ mosaic: { ...area, height, top: Math.min(area.top, 100 - height) } })
              }
            />
            <Slider
              label={t('色块大小', 'Block size')}
              min={4}
              max={120}
              value={area.block}
              onChange={(block) => patch({ mosaic: { ...area, block } })}
            />
            <p className="hint">
              {t(
                '仅遮挡此片段的固定区域。目标移动时请分段调整并检查成片。',
                'The mosaic covers a fixed area. If the subject moves, split the clip, adjust each section, and check the result.',
              )}
            </p>
          </>
        )}
      </Section>
    </>
  )
}

function Equalizer({ c }: { c: Clip }) {
  const sound = c.sound ?? neutralSound
  const presets: Record<string, typeof neutralSound> = {
    [t('原声', 'Flat')]: neutralSound,
    [t('口播', 'Voice')]: { ...neutralSound, low: -3, mid: 4, high: 2, highpass: true },
    [t('低音', 'Bass')]: { ...neutralSound, low: 6, mid: -1, high: 1 },
    [t('电话', 'Phone')]: { ...neutralSound, low: -12, mid: 5, high: -12, highpass: true },
  }
  return (
    <Section title={t('均衡与声像', 'EQ and pan')} reset={{ sound: undefined }}>
      <div className="prop">
        {Object.entries(presets).map(([name, s]) => (
          <button key={name} className="flat" onClick={() => patch({ sound: { ...s, pan: sound.pan } })}>
            {name}
          </button>
        ))}
      </div>
      {(['low', 'mid', 'high', 'pan'] as const).map((key, i) => {
        const max = i === 3 ? 100 : 12
        return (
          <Slider
            key={key}
            label={[t('低频', 'Low'), t('中频', 'Mid'), t('高频', 'High'), t('声像', 'Pan')][i]}
            unit={i === 3 ? '' : 'dB'}
            min={-max}
            max={max}
            value={sound[key]}
            onChange={(n) => patch({ sound: { ...sound, [key]: n } })}
          />
        )
      })}
      <button
        aria-pressed={sound.highpass}
        className="flat"
        onClick={() => patch({ sound: { ...sound, highpass: !sound.highpass } })}
      >
        {t('低切 · 95 Hz', 'Low cut · 95 Hz')}
      </button>
      <p className="hint">
        {t(
          '影响预览和视频导出。声像负值偏左，正值偏右。',
          'Applies to preview and video export. Negative values pan left, positive values pan right.',
        )}
      </p>
    </Section>
  )
}

function TextEditor({ c }: { c: Clip }) {
  const customFonts = useEditor((s) => s.project.fonts)
  const busy = useEditor((s) => s.busy)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => finishEdit, [c.id])
  return (
    <Section title={t('文字样式', 'Text style')}>
      <textarea
        aria-label={t('文字内容', 'Text content')}
        value={c.text}
        onFocus={beginEdit}
        onBlur={finishEdit}
        onChange={(e) => patch({ text: e.target.value })}
      />
      <input
        aria-label={t('副标题', 'Subtitle')}
        className="caption"
        placeholder={t('副标题（可选）', 'Subtitle (optional)')}
        value={c.caption}
        onFocus={beginEdit}
        onBlur={finishEdit}
        onChange={(e) => patch({ caption: e.target.value })}
      />
      <div className="prop">
        <span>{t('字体', 'Font')}</span>
        <Select
          aria-label={t('字体', 'Font')}
          value={c.font}
          onChange={(e) => patch({ font: e.target.value })}
        >
          {fonts.map((font) => (
            <option key={font} value={font}>
              {font === 'monospace' ? t('等宽字体', 'Monospace') : font}
            </option>
          ))}
          {customFonts?.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <input
          aria-label={t('文字颜色', 'Text color')}
          type="color"
          value={c.color}
          onChange={(e) => patch({ color: e.target.value })}
        />
      </div>
      <div className="prop">
        <input
          hidden
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          ref={input}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void importFont(file)
          }}
        />
        <button className="flat" disabled={busy} onClick={() => input.current?.click()}>
          <Upload size={15} /> {t('导入本地字体', 'Import local font')}
        </button>
      </div>
      <Slider
        label={t('字号', 'Font size')}
        min={12}
        max={300}
        value={c.size}
        onChange={(size) => patch({ size })}
      />
      <div className="prop">
        {(['bold', 'shadow', 'backing'] as const).map((k, i) => (
          <button className="flat" key={k} aria-pressed={c[k]} onClick={() => patch({ [k]: !c[k] })}>
            {[t('加粗', 'Bold'), t('阴影', 'Shadow'), t('底色', 'Backing')][i]}
          </button>
        ))}
      </div>
      <div className="prop">
        {(['left', 'center', 'right'] as const).map((align, i) => (
          <button
            key={align}
            className="flat"
            aria-pressed={(c.align ?? 'center') === align}
            onClick={() => patch({ align })}
          >
            {[t('左对齐', 'Left'), t('居中', 'Center'), t('右对齐', 'Right')][i]}
          </button>
        ))}
      </div>
      <Slider
        label={t('字间距', 'Tracking')}
        min={-6}
        max={40}
        value={c.tracking ?? 0}
        onChange={(tracking) => patch({ tracking })}
      />
      <Slider
        label={t('描边', 'Stroke')}
        min={0}
        max={18}
        value={c.stroke ?? 0}
        onChange={(stroke) => patch({ stroke })}
      />
      {!!c.stroke && (
        <div className="prop">
          <span>{t('描边颜色', 'Stroke color')}</span>
          <input
            aria-label={t('描边颜色', 'Stroke color')}
            type="color"
            value={c.strokeColor ?? '#000000'}
            onChange={(e) => patch({ strokeColor: e.target.value })}
          />
        </div>
      )}
    </Section>
  )
}
export function Inspector({ jump }: { jump?: { tab: string; section?: string } } = {}) {
  const project = useEditor((s) => s.project)
  const raw = useEditor(selected)
  const time = useEditor((s) => (selected(s)?.keyframes?.length ? s.time : 0))
  const c = raw ? evaluateClip(raw, time - raw.start) : undefined
  const [tab, setTab] = useState(jump?.tab ?? 'visual')
  useEffect(() => {
    if (!jump?.section) return
    document
      .querySelector<HTMLElement>('.inspector [data-section="' + CSS.escape(jump.section) + '"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [jump])
  if (!c)
    return (
      <aside className="inspector blank">
        <h2>{t('项目设置', 'Project settings')}</h2>
        <Section title={t('画布', 'Canvas')}>
          <div className="prop">
            <span>{t('比例', 'Ratio')}</span>
            <Select
              aria-label={t('项目比例', 'Project aspect ratio')}
              value={project.ratio}
              onChange={(e) => commit({ ratio: e.target.value as Ratio })}
            >
              {ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </div>
          <div className="prop">
            <span>{t('背景色', 'Background')}</span>
            <input
              type="color"
              aria-label={t('背景色', 'Background')}
              value={project.background}
              onChange={(e) => commit({ background: e.target.value })}
            />
          </div>
        </Section>
        <p className="hint">
          {t('选择时间线上的片段来调整属性', 'Select a clip on the timeline to adjust its properties.')}
        </p>
      </aside>
    )
  const a = project.assets.find((it) => it.id === c.asset)
  const labels: Record<string, string> = {
    visual: t('画面', a?.kind === 'image' ? 'Image' : 'Video'),
    text: t('文字', 'Text'),
    motion: t('动画', 'Motion'),
    transform: t('变换', 'Transform'),
    audio: t('音频', 'Audio'),
    speed: t('变速', 'Speed'),
    crop: t('裁剪', 'Crop'),
    duration: t('时长', 'Duration'),
    color: t('调色', 'Color'),
  }
  const tabs = !a
    ? ['text', 'transform', 'motion']
    : a.kind === 'audio'
      ? ['audio', 'speed']
      : [
          'visual',
          'crop',
          'color',
          'motion',
          ...(a.kind === 'video' ? ['audio', 'speed'] : ['duration']),
        ]
  const name = tabs.includes(tab) ? tab : tabs[0]
  const isLocked = locked(project, c)
  return (
    <aside className="inspector">
      <header>
        {tabs.map((id) => (
          <button key={id} className={name === id ? 'active' : ''} onClick={() => setTab(id)}>
            {labels[id]}
          </button>
        ))}
      </header>
      {isLocked && (
        <div className="locked">
          <LockKeyhole /> {t('轨道已锁定', 'Track is locked')}
        </div>
      )}
      <fieldset disabled={isLocked} className="inspector-body" key={name}>
        {raw && ['visual', 'transform', 'motion', 'audio'].includes(name) && <Keybar c={raw} />}
        {(name === 'visual' || name === 'transform') && <Transform c={c} />}
        {name === 'crop' && <MediaControls c={c} />}
        {name === 'text' && <TextEditor c={c} />}
        {name === 'color' && (
          <Section
            title={
              t('色彩调整', 'Color adjustments') +
              (c.look === 'none' ? '' : ' · ' + lookOptions.label(c.look))
            }
            reset={{
              brightness: 100,
              contrast: 100,
              saturation: 100,
              look: 'none',
              hue: 0,
              blur: 0,
              vignette: 0,
            }}
          >
            <Slider
              label={t('亮度', 'Brightness')}
              unit="%"
              min={0}
              max={200}
              value={c.brightness}
              onChange={(brightness) => patch({ brightness })}
            />
            <Slider
              label={t('对比度', 'Contrast')}
              unit="%"
              min={0}
              max={200}
              value={c.contrast}
              onChange={(contrast) => patch({ contrast })}
            />
            <Slider
              label={t('饱和度', 'Saturation')}
              unit="%"
              min={0}
              max={200}
              value={c.saturation}
              onChange={(saturation) => patch({ saturation })}
            />
            <Slider
              label={t('色相', 'Hue')}
              min={-180}
              max={180}
              unit="°"
              value={c.hue ?? 0}
              onChange={(hue) => patch({ hue })}
            />
            <Slider
              label={t('模糊', 'Blur')}
              min={0}
              max={25}
              value={c.blur ?? 0}
              onChange={(blur) => patch({ blur })}
            />
            <Slider
              label={t('暗角', 'Vignette')}
              min={0}
              max={100}
              unit="%"
              value={c.vignette ?? 0}
              onChange={(vignette) => patch({ vignette })}
            />
          </Section>
        )}
        {name === 'motion' && a && (
          <Section title={t('镜头移动', 'Camera motion')} reset={{ motion: 'none' }}>
            <div className="prop">
              <span>{t('方向', 'Direction')}</span>
              <Select
                aria-label={t('镜头移动', 'Camera motion')}
                value={c.motion}
                onChange={(e) => patch({ motion: e.target.value as Motion })}
              >
                {motions.ids.map((m) => (
                  <option key={m} value={m}>
                    {motions.label(m)}
                  </option>
                ))}
              </Select>
            </div>
          </Section>
        )}
        {name === 'motion' && !a && (
          <Section
            title={t('文字入场', 'Text entrance')}
            reset={{ textMotion: 'none', motionTime: 0.65 }}
          >
            <div className="moves">
              {textMotions.ids.map((textMotion) => (
                <button
                  key={textMotion}
                  className={(c.textMotion ?? 'none') === textMotion ? 'picked' : ''}
                  onClick={() => patch({ textMotion })}
                >
                  {textMotions.label(textMotion)}
                </button>
              ))}
            </div>
            <Slider
              label={t('时长', 'Duration')}
              unit="s"
              min={0.1}
              max={5}
              step={0.05}
              value={c.motionTime ?? 0.65}
              onChange={(motionTime) => patch({ motionTime })}
            />
          </Section>
        )}
        {name === 'audio' && (
          <Section title={t('音量调整', 'Volume')} reset={{ volume: 100 }}>
            <Slider
              label={t('音量', 'Volume')}
              unit="%"
              value={c.volume}
              min={0}
              max={200}
              onChange={(volume) => patch({ volume })}
            />
          </Section>
        )}
        {(name === 'motion' || name === 'audio') && <Fades c={c} />}
        {name === 'audio' && <Equalizer c={c} />}
        {name === 'audio' && <AudioActions c={c} />}
        {(name === 'duration' || name === 'speed') && (
          <Section title={t('播放设置', 'Playback settings')}>
            {name === 'speed' && (
              <Slider
                min={0.25}
                max={4}
                step={0.05}
                label={t('倍速', 'Speed')}
                unit="×"
                value={c.rate}
                onChange={(rate) => patch({ rate, length: (c.length * c.rate) / rate })}
              />
            )}
            <div className="prop">
              <span>{t('时长', 'Duration')}</span>
              <Numeric
                label={t('片段时长', 'Clip duration')}
                min={1 / 30}
                step={0.1}
                max={name === 'duration' ? 3600 : (a!.duration - c.offset) / c.rate}
                unit="s"
                value={c.length}
                onChange={(length) => patch({ length })}
              />
            </div>
          </Section>
        )}
      </fieldset>
    </aside>
  )
}
