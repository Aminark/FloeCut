import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ChevronFirst, ChevronLast, Pause, Play, RotateCcw, ScanLine, Star } from 'lucide-react'
import { commit, current, seek, selected, tell, update, useEditor } from './editor'
import { clamp, frame, timecode, type Asset } from './model'
import { findScenes, sourceEdit, type EditMode } from './sourceEdits'
import { Modal, Select, Tool, Wave } from './ui'

const editNames: Record<EditMode, string> = {
  追加: 'Append',
  插入: 'Insert',
  覆盖: 'Overwrite',
  替换所选: 'Replace',
  画中画: 'Picture in picture',
}
const modeLabel = (mode: EditMode) => t(mode, editNames[mode])
export function SourceViewer({ asset, close }: { asset: Asset; close: () => void }) {
  const { project, time } = current()
  const clip = useEditor(selected)
  const still = asset.kind === 'image'
  const video = asset.kind === 'video'
  const tracks = project.tracks.filter((t) => t.kind === (asset.kind === 'audio' ? 'audio' : 'visual'))
  const target = tracks.find((t) => t.id === clip?.track && !t.locked) ?? tracks.find((t) => !t.locked)
  const [track, setTrack] = useState(target?.id ?? '')
  const [mode, setMode] = useState<EditMode>('追加')
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(asset.duration)
  const [pos, setPos] = useState(0)
  const [playing, setPlaying] = useState(false)
  const media = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [cuts, setCuts] = useState<number[]>()
  const [ignored, setIgnored] = useState<number[]>([])
  const [progress, setProgress] = useState<number>()
  const [sensitivity, setSensitivity] = useState(0.39)
  const scanning = progress !== undefined
  const scan = useRef<AbortController>(null)
  const [name, setName] = useState(asset.name)
  const [star, setStar] = useState(!!asset.favorite)
  const changed = name.trim() !== asset.name || star !== !!asset.favorite
  const assets = project.assets.map((a) =>
    a.id === asset.id ? { ...a, name: name.trim() || asset.name, favorite: star } : a,
  )
  const kept = cuts?.filter((c) => !ignored.includes(c)) ?? []
  function saveInfo() {
    if (changed) commit({ assets })
    close()
  }
  function apply() {
    setError('')
    try {
      const { tracks, clips, added } = sourceEdit(project, {
        asset,
        from,
        to,
        cuts: kept,
        at: time,
        selection: clip?.id ?? '',
        track,
        mode,
      })
      commit({ tracks, clips, assets }, added[0].id)
      seek(added[0].start)
      update({ group: added.slice(1).map((c) => c.id) })
      close()
      tell(
        mode === '画中画'
          ? t('已添加画中画图层', 'Picture-in-picture layer added')
          : t(
              `已${mode} · ${added.length} 个片段`,
              `${modeLabel(mode)} complete · ${added.length} ${added.length === 1 ? 'clip' : 'clips'}`,
            ),
      )
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function jump(n: number) {
    const el = media.current
    if (!el) return
    el.pause()
    el.currentTime = clamp(n, 0, asset.duration)
    setPos(el.currentTime)
  }
  function toggle() {
    const el = media.current
    if (!el) return
    if (!el.paused) return el.pause()
    if (el.currentTime < from || el.currentTime >= to - 0.01) el.currentTime = from
    el.play().catch(() =>
      setError(
        t(
          '无法预览，请检查浏览器是否支持此格式',
          'Cannot preview this file. Check browser support for its format.',
        ),
      ),
    )
  }
  function mark(side: 'in' | 'out') {
    const value = frame(media.current?.currentTime ?? pos)
    if (side === 'in') setFrom(Math.max(0, Math.min(value, to - 1 / 30)))
    else setTo(Math.min(asset.duration, Math.max(value, from + 1 / 30)))
    setCuts(undefined)
  }
  useEffect(() => {
    const el = media.current
    return () => {
      scan.current?.abort()
      el?.pause()
    }
  }, [])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        still ||
        scanning ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target as HTMLElement).matches('input:not([type=range]),select')
      )
        return
      switch (e.key.toLowerCase()) {
        case 'i':
          mark('in')
          break
        case 'o':
          mark('out')
          break
        case ' ':
          toggle()
          break
        case 'arrowleft':
          jump(pos - 1 / 30)
          break
        case 'arrowright':
          jump(pos + 1 / 30)
          break
        default:
          return
      }
      e.preventDefault()
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    if (!playing) return
    let id = 0
    function tick() {
      const el = media.current
      if (!el || el.paused) return
      if (el.currentTime >= to) return jump(to)
      setPos(el.currentTime)
      id = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(id)
  }, [playing, to])
  async function analyze() {
    if (scanning) {
      scan.current?.abort()
      return
    }
    const ctrl = new AbortController()
    scan.current = ctrl
    media.current?.pause()
    setProgress(0)
    setIgnored([])
    setCuts(undefined)
    setError('')
    try {
      setCuts(await findScenes(asset, from, to, sensitivity, ctrl.signal, setProgress))
    } catch (e) {
      if (!ctrl.signal.aborted) setError((e as Error).message)
    } finally {
      setProgress(undefined)
    }
  }
  const help: Record<EditMode, string> = {
    追加: t('放到该轨道末尾', 'Add at the end of this track'),
    插入: t(
      '在播放头处切开，后半段和后续片段向后顺延',
      'Split at the playhead and shift the remaining clips to the right',
    ),
    覆盖: t(
      '从播放头开始，替换该轨道上重叠的内容',
      'Overwrite overlapping clips on this track from the playhead',
    ),
    替换所选: t(
      '保留所选片段的时长、速度和画面效果，忽略检测切点',
      'Keep the selected clip’s duration, speed and effects. Ignore detected cuts.',
    ),
    画中画: t(
      '添加到新轨道，可在画布上拖动位置',
      'Add to a new track. Drag on the canvas to reposition.',
    ),
  }
  return (
    <Modal title={t('素材预剪', 'Trim media')} close={close}>
      <div className="source-view">
        <div className="source-title">
          <input
            aria-label={t('素材名称', 'Media name')}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Tool
            title={star ? t('取消收藏', 'Remove from favorites') : t('收藏素材', 'Add to favorites')}
            aria-pressed={star}
            onClick={() => setStar(!star)}
          >
            <Star fill={star ? 'currentColor' : 'none'} />
          </Tool>
          {changed && (
            <button className="secondary" onClick={saveInfo}>
              {t('保存信息', 'Save details')}
            </button>
          )}
        </div>
        <div className={'source-screen ' + asset.kind}>
          {still ? (
            <img src={asset.src} alt={asset.name} />
          ) : (
            <>
              <video
                playsInline
                preload="auto"
                src={asset.src}
                ref={media}
                onClick={toggle}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPos(to)}
              />
              {!video && <Wave asset={asset} />}
            </>
          )}
        </div>
        {!still ? (
          <>
            <div className="source-scrub">
              <div
                style={{
                  left: (100 * from) / asset.duration + '%',
                  width: (100 * (to - from)) / asset.duration + '%',
                }}
              />
              {kept.map((n) => (
                <i key={n} style={{ left: (100 * n) / asset.duration + '%' }} />
              ))}
              <input
                aria-label={t('预剪定位', 'Seek in source')}
                type="range"
                min={0}
                max={asset.duration}
                step="any"
                value={pos}
                onChange={(e) => jump(+e.target.value)}
              />
            </div>
            <div className="source-transport">
              <Tool title={t('上一帧', 'Previous frame')} onClick={() => jump(pos - 1 / 30)}>
                <ChevronFirst />
              </Tool>
              <Tool
                title={playing ? t('暂停预剪', 'Pause preview') : t('播放选区', 'Play selection')}
                onClick={toggle}
              >
                {playing ? <Pause /> : <Play />}
              </Tool>
              <Tool title={t('下一帧', 'Next frame')} onClick={() => jump(pos + 1 / 30)}>
                <ChevronLast />
              </Tool>
              <output>{timecode(pos)}</output>
              <button
                disabled={scanning}
                title={t('设置素材入点 (I)', 'Set source In (I)')}
                onClick={() => mark('in')}
              >
                {t('入点', 'In')} {timecode(from)}
              </button>
              <button
                disabled={scanning}
                title={t('设置素材出点 (O)', 'Set source Out (O)')}
                onClick={() => mark('out')}
              >
                {t('出点', 'Out')} {timecode(to)}
              </button>
              <Tool
                title={t('清除素材选区', 'Clear source selection')}
                disabled={scanning}
                onClick={() => {
                  setFrom(0)
                  setTo(asset.duration)
                  setCuts(undefined)
                }}
              >
                <RotateCcw />
              </Tool>
            </div>
          </>
        ) : (
          <div className="source-transport">
            {t('图片时长（秒）', 'Image duration (s)')}
            <input
              aria-label={t('图片时长', 'Image duration')}
              type="number"
              min={0.1}
              max={3600}
              step={0.1}
              value={to || ''}
              onChange={(e) => setTo(clamp(+e.target.value, 0, 3600))}
            />
          </div>
        )}
        {video && (
          <div className="source-scan">
            <div>
              <button className="secondary" onClick={analyze}>
                <ScanLine />
                {scanning
                  ? t('停止检测 ', 'Stop scan ') + Math.round(progress * 100) + '%'
                  : t('检测镜头切换', 'Detect scenes')}
              </button>
              <Select
                aria-label={t('镜头检测灵敏度', 'Scene detection sensitivity')}
                disabled={scanning}
                value={sensitivity}
                onChange={(e) => setSensitivity(+e.target.value)}
              >
                <option value={0.54}>{t('低灵敏度', 'Low')}</option>
                <option value={0.39}>{t('中灵敏度', 'Medium')}</option>
                <option value={0.24}>{t('高灵敏度', 'High')}</option>
              </Select>
              <span>
                {cuts
                  ? cuts.length
                    ? t(
                        `采用 ${kept.length} 个切点 · 点击时间定位`,
                        `Cuts kept · ${kept.length}. Click a time to jump.`,
                      )
                    : t('未发现明显切换', 'No clear scene changes found')
                  : t('按选区内的画面变化查找切点', 'Find visual cuts in the selection')}
              </span>
            </div>
            {!!cuts?.length && (
              <div className="cut-suggestions">
                {cuts.map((n) => (
                  <div key={n}>
                    <input
                      aria-label={t('采用 ', 'Keep cut at ') + timecode(n)}
                      type="checkbox"
                      checked={!ignored.includes(n)}
                      onChange={() =>
                        setIgnored(
                          ignored.includes(n) ? ignored.filter((k) => k !== n) : [...ignored, n],
                        )
                      }
                    />
                    <button onClick={() => jump(n)}>{timecode(n)}</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="source-target">
          <span>{t('放置到', 'Place on')}</span>
          <Select
            aria-label={t('目标轨道', 'Destination track')}
            value={track}
            disabled={mode === '画中画'}
            onChange={(e) => setTrack(e.target.value)}
          >
            {tracks.map((lane, i) => (
              <option key={lane.id} disabled={lane.locked} value={lane.id}>
                {lane.name ||
                  (asset.kind === 'audio' ? t('音频轨 ', 'Audio ') : t('画面轨 ', 'Video ')) + (i + 1)}
                {lane.locked ? t(' · 已锁定', ' · Locked') : ''}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t('剪辑方式', 'Edit mode')}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as EditMode)
              setError('')
            }}
          >
            {(Object.keys(help) as EditMode[])
              .filter((k) => k !== '画中画' || asset.kind !== 'audio')
              .map((k) => (
                <option key={k} value={k}>
                  {modeLabel(k)}
                </option>
              ))}
          </Select>
          <button className="primary" disabled={scanning} onClick={apply}>
            {mode === '画中画'
              ? t('添加画中画', 'Add overlay')
              : mode === '替换所选'
                ? modeLabel(mode)
                : modeLabel(mode) + ' ' + +(to - from).toFixed(2) + t(' 秒', ' s')}
          </button>
        </div>
        <p className={error ? 'danger' : ''}>{error || help[mode]}</p>
      </div>
    </Modal>
  )
}
