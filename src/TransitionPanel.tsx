import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Trash2 } from 'lucide-react'
import { commit, seek, selected, tell, useEditor } from './editor'
import { clamp, type Asset, type Clip } from './model'
import { Slider } from './ui'
import {
  applyTrackTransitions,
  nextClip,
  paintTransition,
  previousClip,
  transitionLength,
  transitionNames,
  type TransitionType,
} from './transitions'
import './transitions.css'

function thumbnail(asset: Asset | undefined, clip: Clip | undefined, atEnd: boolean) {
  if (!asset || !clip) return
  const frames = asset.frames
  if (!frames?.length) return asset.thumb
  const time = clip.offset + (atEnd ? clip.length * clip.rate : 0)
  return frames[clamp(Math.floor((time / asset.duration) * frames.length), 0, frames.length - 1)]
}

function useFrame(url: string) {
  const [image, setImage] = useState<HTMLImageElement>()
  useEffect(() => {
    const img = new Image()
    img.onload = () => setImage(img)
    img.src = url
    return () => {
      img.onload = null
    }
  }, [url])
  return image
}

function cover(image: HTMLImageElement) {
  return (ctx: CanvasRenderingContext2D) => {
    const { width, height } = ctx.canvas
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
    const w = scale * image.naturalWidth,
      h = scale * image.naturalHeight
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
  }
}

function Preview({
  type,
  from,
  to,
}: {
  type: TransitionType
  from?: HTMLImageElement
  to?: HTMLImageElement
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const button = canvas.parentElement!
    const ctx = canvas.getContext('2d')
    if (!from || !to || !ctx) return
    const a = cover(from),
      b = cover(to)
    const render = (progress: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      paintTransition(ctx, type, progress, a, b)
    }
    let handle = 0
    const still = () => {
      cancelAnimationFrame(handle)
      render(type === 'black' || type === 'flash' ? 0.31 : 0.5)
    }
    const animate = () => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      cancelAnimationFrame(handle)
      const start = performance.now()
      const frame = (t: number) => {
        const p = (t - start) / 950
        render(p)
        if (p < 1) handle = requestAnimationFrame(frame)
      }
      handle = requestAnimationFrame(frame)
    }
    still()
    button.addEventListener('pointerenter', animate)
    button.addEventListener('pointerleave', still)
    return () => {
      cancelAnimationFrame(handle)
      button.removeEventListener('pointerenter', animate)
      button.removeEventListener('pointerleave', still)
    }
  }, [type, from, to])
  return <canvas aria-hidden="true" ref={ref} width={256} height={144} />
}

export function Transitions() {
  const selectedClip = useEditor(selected)
  const project = useEditor((s) => s.project)
  const lane = project.tracks.find((t) => t.id === selectedClip?.track && t.kind === 'visual')
  const c = lane ? selectedClip : undefined
  const [useEnd, setUseEnd] = useState(false)
  useEffect(() => setUseEnd(false), [c?.id])
  const [seconds, setSeconds] = useState(0.7)
  const left = c && previousClip(c, project.clips)
  const right = c && nextClip(c, project.clips)
  const after = !!right && (!left || useEnd)
  const before = after ? c : left
  const target = after ? right : left ? c : undefined
  const find = (clip?: Clip) => project.assets.find((a) => a.id === clip?.asset)
  const first = find(before),
    second = find(target)
  const from = useFrame(thumbnail(first, before, true) ?? './demo/coast.webp')
  const to = useFrame(thumbnail(second, target, false) ?? './demo/sunset.webp')
  const active = target?.transition
  const duration = active?.duration ?? seconds
  const notice = !c
    ? t('在时间线上选择视频或照片', 'Select a video or photo on the timeline')
    : lane?.locked
      ? t('请先解锁该视频轨道', 'Unlock this video track first')
      : lane?.hidden
        ? t('请先显示该视频轨道', 'Show this video track first')
        : !target
          ? t('请把两个镜头在同一轨道上首尾相接', 'Place two clips end to end on the same track')
          : ''

  function apply(transition?: Clip['transition'], all = false) {
    if (!target || notice) return
    const clips = all
      ? applyTrackTransitions(project.clips, target.track, transition)
      : project.clips.map((clip) => (clip === target ? { ...clip, transition } : clip))
    commit({ clips })
    const progress = transition?.type === 'black' || transition?.type === 'flash' ? 0.3 : 0.5
    const previewLength = transitionLength({ ...target, transition })
    seek(target.start + previewLength * progress)
    if (all) tell(t('已应用到本轨道的全部相邻镜头', 'Applied to every cut on this track'))
  }
  function changeDuration(next: number) {
    setSeconds(next)
    if (active) apply({ ...active, duration: next })
  }
  return (
    <div className="transitions">
      {notice ? (
        <p className="transition-notice">{notice}</p>
      ) : (
        <>
          {left && right && (
            <div className="transition-position">
              <button aria-pressed={!after} onClick={() => setUseEnd(false)}>
                {t('片段开头', 'Clip start')}
              </button>
              <button aria-pressed={after} onClick={() => setUseEnd(true)}>
                {t('片段结尾', 'Clip end')}
              </button>
            </div>
          )}
          <div className="transition-pair">
            <span title={first?.name}>{first?.name}</span>
            <ArrowRight />
            <span title={second?.name}>{second?.name}</span>
          </div>
        </>
      )}
      <Slider
        label={t('时长', 'Duration')}
        min={0.1}
        max={3}
        step={0.05}
        unit="s"
        value={duration}
        onChange={changeDuration}
      />
      {target && duration > target.length && (
        <p className="transition-notice">
          {t(
            `当前镜头仅能显示 ${target.length.toFixed(2)} 秒`,
            `This clip lasts only ${target.length.toFixed(2)} s`,
          )}
        </p>
      )}
      <div className="transition-options">
        {(Object.keys(transitionNames) as TransitionType[]).map((type) => (
          <button
            key={type}
            disabled={!!notice}
            aria-pressed={active?.type === type}
            onClick={() => apply({ type, duration })}
          >
            <Preview type={type} from={from} to={to} />
            {active?.type === type && <Check />}
            {transitionNames[type]}
          </button>
        ))}
      </div>
      <div className="transition-actions">
        <button className="secondary" disabled={!!notice || !active} onClick={() => apply(active, true)}>
          {t('应用到整轨', 'Apply to track')}
        </button>
        <button className="secondary" disabled={!!notice || !active} onClick={() => apply()}>
          <Trash2 />
          {t('移除转场', 'Remove')}
        </button>
      </div>
      {lane &&
        project.clips.some((clip) => clip.track === lane.id && clip.transition) &&
        !lane.locked &&
        !lane.hidden && (
          <button
            className="clear-transitions"
            onClick={() => commit({ clips: applyTrackTransitions(project.clips, lane.id) })}
          >
            {t('移除本轨道全部转场', 'Remove all transitions on this track')}
          </button>
        )}
    </div>
  )
}
