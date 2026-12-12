import { current, seek, tell, update, useEditor } from './editor'
import { dimensions, duration, inside, clamp, motionProgress, workRange, end } from './model'
import type { Asset, Clip, Project } from './model'
import { builtins } from './media'
import { soundStrip } from './audio'
import { availableFormats, exportVideo, type ExportFormat, type ExportMode } from './export'
import {
  exportWebCodecs,
  hasProjectAudio,
  interruptible,
  mixedWav,
  mixProjectAudio,
  probeOfflineFormats,
} from './webcodecs'
import { encodeGif } from './gif'
import { drawMedia } from './effects'
import { evaluateClip } from './keyframes'
import { paintTransition, transitionFrame } from './transitions'
import { t } from './i18n'

type Source = HTMLImageElement | HTMLMediaElement
type Entry = {
  source: Source
  src: string
  events: AbortController
  visible: boolean
  position?: number
  strip?: ReturnType<typeof channelStrip>
}

const sources = new Map<string, Entry>()
let ctx: AudioContext, monitor: GainNode, mix: MediaStreamAudioDestinationNode
let monitorMuted = false
let canvas: HTMLCanvasElement
let resolution = 720
let tickId = 0
let rendering: { stopAt: number; offline: boolean; cancel: AbortController } | undefined
export const textBounds = new Map<string, { x: number; y: number; w: number; h: number }>()
export { neutralSound } from './audio'

function channelStrip(source: HTMLMediaElement) {
  const { output, setSound, disconnect } = soundStrip(ctx, ctx.createMediaElementSource(source))
  output.connect(monitor)
  output.connect(mix)
  let last: Clip['sound'] | null = null
  let volume = 0,
    stop = 0
  return {
    set(sound: Clip['sound'], level: number, remaining: number, starting: boolean) {
      if (last !== sound) {
        last = sound
        setSound(sound)
      }
      // De-click both edges of hard cuts, including cuts between animation frames.
      const now = ctx.currentTime
      if (!starting && volume === level && Math.abs(now + remaining - stop) < 0.05) return
      volume = level
      stop = now + remaining
      output.gain.cancelScheduledValues(now)
      output.gain.setTargetAtTime(level, now, 0.003)
      output.gain.setTargetAtTime(0, Math.max(now, stop - 0.01), 0.002)
    },
    disconnect,
  }
}

async function initSound() {
  if (!ctx) {
    ctx = new AudioContext()
    monitor = ctx.createGain()
    monitor.connect(ctx.destination)
    mix = ctx.createMediaStreamDestination()
  }
  await ctx.resume()
}

function load(asset: Asset): Entry {
  const source = asset.kind === 'image' ? new Image() : document.createElement(asset.kind)
  const events = new AbortController()
  const entry: Entry = { source, src: asset.src, events, visible: false }
  const { signal } = events
  source.addEventListener(
    'error',
    () => {
      const error = new Error(t('无法读取 ', 'Cannot load ') + asset.name)
      events.abort(error)
      rendering?.cancel.abort(error)
      draw()
    },
    { signal },
  )
  if (source instanceof HTMLMediaElement) {
    source.preload = 'auto'
    if (source instanceof HTMLVideoElement) source.playsInline = true
    source.addEventListener(
      'loadedmetadata',
      () => {
        if (
          entry.position !== undefined &&
          !source.seeking &&
          Math.abs(source.currentTime - entry.position) > 0.001
        )
          source.currentTime = entry.position
      },
      { signal },
    )
    source.addEventListener('seeked', draw, { signal })
    source.addEventListener('loadeddata', draw, { signal })
  } else source.addEventListener('load', draw, { signal })
  // Static hosts may not serve byte ranges. Keep the short built-in tracks seekable.
  if (asset.kind === 'audio' && builtins.get(asset.id)?.src === asset.src) {
    fetch(asset.src, { signal })
      .then((response) => response.blob())
      .then((blob) => {
        if (signal.aborted) return
        const url = URL.createObjectURL(blob)
        signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
        source.src = url
      })
      .catch(() => {
        if (!signal.aborted) source.src = asset.src
      })
  } else source.src = asset.src
  return entry
}

function release(entry: Entry) {
  entry.events.abort(new Error(t('画面已改变，请重新选帧', 'The frame changed. Select it again.')))
  entry.strip?.disconnect()
  const el = entry.source
  if (el instanceof HTMLMediaElement) el.pause()
  el.removeAttribute('src')
  if (el instanceof HTMLMediaElement) el.load()
}

function ready({ source }: Entry) {
  return source instanceof HTMLMediaElement
    ? !source.seeking && source.readyState >= 2
    : source.complete && source.naturalWidth > 0
}

// A paused seek can supersede an unfinished one while scrubbing. Remember the
// requested position so browsers rounding currentTime don't loop on seeked.
function align(entry: Entry, c: Clip, time: number, playing: boolean, muted = false) {
  const el = entry.source
  if (!(el instanceof HTMLMediaElement) || !el.src || entry.events.signal.aborted) return
  const local = time - c.start
  const running = playing && inside(c, time)
  if (!running && !el.paused) {
    entry.strip?.set(c.sound, 0, 0, true)
    el.pause()
  }
  // Hold the outgoing shot on its final frame without playing trimmed audio.
  const span = c.length * c.rate
  const offset = time >= end(c) ? Math.max(0, span - 1 / 30) : Math.max(0, local) * c.rate
  const offline = rendering?.offline && entry.visible && el instanceof HTMLVideoElement
  // A seek exactly on a frame boundary can round down to the preceding frame.
  // Move the source seek just inside it without changing animation or output timestamps.
  const inset = offline ? Math.min(0.001, Math.max(0, span - offset) / 2) : 0
  const position = c.offset + offset + inset
  const tolerance = running ? (el.paused ? 1 / 30 : 0.16) : 0.001
  if (
    entry.position !== position &&
    (offline || (el.seeking ? !running : Math.abs(el.currentTime - position) > tolerance))
  )
    el.currentTime = position
  entry.position = running ? undefined : position
  if (!running) return
  if (el.playbackRate !== c.rate) el.playbackRate = c.rate
  entry.strip ??= channelStrip(el)
  const remaining = Math.min(end(c), rendering?.stopAt ?? Infinity) - time
  entry.strip.set(c.sound, muted ? 0 : (c.volume / 100) * fadeAt(c, local), remaining, el.paused)
  if (el.paused && !el.ended) el.play().catch(() => {})
}

// Clip identities keep overlapping uses of one asset independently seekable.
// Bound both the lead time and the decoder count on tightly split tracks.
function syncSources(project: Project, time: number, playing: boolean) {
  const layers = []
  const wanted = new Map<string, { clip: Clip; visible: boolean; muted?: boolean }>()
  const limit = Math.min(time + 4, rendering?.stopAt ?? Infinity)
  for (const lane of [...project.tracks].reverse()) {
    if (lane.hidden || (rendering?.offline && lane.kind === 'audio')) continue
    const next: Clip[] = []
    for (const raw of project.clips) {
      if (raw.track !== lane.id || raw.start >= limit || end(raw) <= time) continue
      if (raw.start > time) {
        if (raw.asset) next.push(raw)
        continue
      }
      const local = time - raw.start
      const clip = evaluateClip(raw, local)
      if (clip.asset) wanted.set(clip.id, { clip, visible: lane.kind !== 'audio', muted: lane.muted })
      if (lane.kind === 'audio') continue
      const transition = lane.kind === 'visual' && transitionFrame(clip, project.clips, local)
      if (transition) wanted.set(transition.previous.id, { clip: transition.previous, visible: true })
      layers.push({ clip, local, transition })
    }
    for (const clip of next.sort((a, b) => a.start - b.start).slice(0, 3))
      wanted.set(clip.id, { clip, visible: false })
  }
  for (const [id, entry] of sources) {
    if (wanted.has(id)) continue
    release(entry)
    sources.delete(id)
  }
  for (const [id, { clip, visible, muted }] of wanted) {
    const asset = project.assets.find((a) => a.id === clip.asset)
    let entry = sources.get(id)
    if (!asset || entry?.src !== asset.src) {
      if (entry) release(entry)
      if (!asset) {
        sources.delete(id)
        continue
      }
      entry = load(asset)
      sources.set(id, entry)
    }
    entry.visible = visible
    align(entry, clip, time, playing, muted)
  }
  return layers
}

const fallback = '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

function drawText(g: CanvasRenderingContext2D, c: Clip, unit: number, local: number) {
  const t = clamp(local / Math.min(c.length, c.motionTime ?? 0.65), 0, 1)
  const remaining = (1 - t) ** 3
  if (c.textMotion === 'rise' || c.textMotion === 'slide') {
    g.globalAlpha *= 1 - remaining
    if (c.textMotion === 'rise') g.translate(0, 85 * unit * remaining)
    else g.translate(-430 * unit * remaining, 0)
  }
  if (c.textMotion === 'bounce' || c.textMotion === 'zoom') {
    const k = c.textMotion === 'bounce' ? 1 - Math.cos(t * 9) * remaining : 1 - remaining
    g.scale(k, k)
  }
  const typing = c.textMotion === 'typewriter'
  if (c.tracking) g.letterSpacing = c.tracking * unit + 'px'
  const fontSize = c.size * unit
  const family = c.font === 'monospace' ? c.font : JSON.stringify(c.font)
  g.font = (c.bold ? '700 ' : '400 ') + fontSize + 'px ' + family + ', ' + fallback
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const lines = c.text.split('\n')
  const width = Math.max(...lines.map((s) => g.measureText(s).width))
  const height = fontSize * 1.2 * lines.length
  const m = g.getTransform()
  textBounds.set(c.id, { x: m.e, y: m.f, w: (width * c.scale) / 100, h: (height * c.scale) / 100 })
  if (c.backing) {
    g.fillStyle = 'rgba(0,0,0,.62)'
    g.fillRect(-width / 2 - fontSize * 0.24, -height / 2, width + fontSize * 0.48, height)
  }
  g.fillStyle = c.color
  if (c.shadow) {
    g.shadowColor = 'rgba(0,0,0,.43)'
    g.shadowOffsetY = 2 * unit
    g.shadowBlur = 10 * unit
  }
  let count = Math.floor(Array.from(c.text).length * t)
  const align = c.align ?? 'center'
  lines.forEach((line, i) => {
    const chars = Array.from(line)
    const visible = typing ? chars.slice(0, Math.max(0, count)).join('') : line
    count -= chars.length + 1
    const rowWidth = g.measureText(line).width
    g.textAlign = 'left'
    const x = align === 'left' ? -width / 2 : align === 'right' ? width / 2 - rowWidth : -rowWidth / 2
    const y = (i - (lines.length - 1) / 2) * fontSize * 1.2
    if (c.stroke) {
      g.lineWidth = c.stroke * unit * 2
      g.lineJoin = 'round'
      g.strokeStyle = c.strokeColor ?? '#000000'
      g.strokeText(visible, x, y)
    }
    g.fillText(visible, x, y)
  })
  if (c.caption && (!typing || t === 1)) {
    g.textAlign = 'center'
    g.letterSpacing = '0px'
    g.font = '700 ' + fontSize * 0.145 + 'px Manrope, ' + fallback
    const letters = Array.from(c.caption)
    const spacing = fontSize * 0.064
    const widths = letters.map((ch) => g.measureText(ch).width)
    let x = -(widths.reduce((a, b) => a + b, 0) + spacing * (letters.length - 1)) / 2
    letters.forEach((ch, i) => {
      g.fillText(ch, x + widths[i] / 2, height / 2 + fontSize * 0.17)
      x += widths[i] + spacing
    })
  }
}

function fadeAt(c: Clip, local: number) {
  return clamp(
    Math.min(1, c.fadeIn ? local / c.fadeIn : 1, c.fadeOut ? (c.length - local) / c.fadeOut : 1),
    0,
    1,
  )
}

function paintClip(g: CanvasRenderingContext2D, c: Clip, source: Source | undefined, local: number) {
  const { width: w, height: h } = g.canvas
  const unit = w / 1280
  g.save()
  g.globalAlpha *= (c.opacity / 100) * fadeAt(c, local)
  const progress = motionProgress(c, local)
  const pan = c.motion === 'pan-left' || c.motion === 'pan-right'
  const dx = pan ? (c.motion === 'pan-left' ? -1 : 1) * (progress - 0.5) * w * 0.09 : 0
  const zoom = pan
    ? 1.1
    : 1 + (c.motion === 'zoom-in' ? progress : c.motion === 'zoom-out' ? 1 - progress : 0) * 0.1
  g.translate(w / 2 + c.x * unit + dx, h / 2 + c.y * unit)
  g.rotate((c.rotation * Math.PI) / 180)
  const scale = (c.scale / 100) * zoom
  g.scale(c.flipX ? -scale : scale, c.flipY ? -scale : scale)
  if (!c.asset) drawText(g, c, unit, local)
  else if (
    source instanceof HTMLImageElement ||
    (source instanceof HTMLVideoElement && source.readyState >= 2)
  ) {
    drawMedia(g, c, source, w, h)
  }
  g.restore()
}

export function draw() {
  // During frame stepping only offlineFrame paints, after all seeks have settled.
  if (!canvas || rendering?.offline) return
  const { project, time, playing, muted, exporting } = current()
  const drawnTime = Math.min(time, Math.max(0, duration(project) - 0.001))
  const layers = syncSources(project, drawnTime, playing)
  if (monitor && monitorMuted !== (muted || exporting)) {
    monitorMuted = muted || exporting
    const level = monitorMuted ? 0 : 1
    if (playing) monitor.gain.setTargetAtTime(level, ctx.currentTime, 0.003)
    else monitor.gain.setValueAtTime(level, ctx.currentTime)
  }
  // Keep the last complete frame until every visible layer, including both
  // sides of a transition, can be painted together.
  for (const entry of sources.values())
    if (entry.visible && !entry.events.signal.aborted && !ready(entry)) return
  paintLayers(project, layers)
}

function paintLayers(project: Project, layers: ReturnType<typeof syncSources>) {
  textBounds.clear()
  const [w, h] = dimensions(project.ratio, resolution)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const g = canvas.getContext('2d', { alpha: false })!
  g.fillStyle = project.background
  g.fillRect(0, 0, w, h)
  for (const { clip, local, transition } of layers) {
    const source = sources.get(clip.id)?.source
    const outgoing = transition && sources.get(transition.previous.id)?.source
    if (transition && outgoing) {
      const { previous, progress, type } = transition
      const last = evaluateClip(previous, previous.length)
      paintTransition(
        g,
        type,
        progress,
        (layer) => paintClip(layer, last, outgoing, previous.length),
        (layer) => paintClip(layer, clip, source, local),
      )
    } else paintClip(g, clip, source, local)
  }
}

function animate(stopAt?: number) {
  let start = performance.now(),
    offset = current().time
  update({ playing: true })
  const tick = () => {
    if (!current().playing) return
    const t = offset + (performance.now() - start) / 1000
    const { project, loop } = current()
    const region = loop && stopAt === undefined ? workRange(project) : undefined
    const total = stopAt ?? region?.end ?? duration(project)
    if (t >= total && loop && stopAt === undefined && total > 0) {
      offset = region?.start ?? 0
      start = performance.now()
      update({ time: offset })
      tickId = requestAnimationFrame(tick)
    } else if (t >= total) seek(stopAt === undefined ? total : Math.max(0, total - 0.001))
    else {
      update({ time: t })
      tickId = requestAnimationFrame(tick)
    }
  }
  tick()
}

export function pause() {
  update({ playing: false })
}

export async function playPause() {
  if (current().playing) return pause()
  const { project, time } = current()
  const total = duration(project)
  if (!total) return tell(t('先添加一段素材', 'Add media first.'))
  const region = current().loop ? workRange(project) : undefined
  if (time >= (region?.end ?? total) - 0.001 || time < (region?.start ?? 0)) seek(region?.start ?? 0)
  try {
    await initSound()
  } catch {
    return tell(t('无法启用音频，请检查浏览器设置', 'Cannot enable audio. Check your browser settings.'))
  }
  if (!current().playing) animate()
}

export function attach(el: HTMLCanvasElement) {
  canvas = el
  draw()
  const unsub = useEditor.subscribe((state, prev) => {
    if (state.playing !== prev.playing && !state.playing) cancelAnimationFrame(tickId)
    if (
      state.project !== prev.project ||
      state.time !== prev.time ||
      state.playing !== prev.playing ||
      state.muted !== prev.muted
    )
      draw()
  })
  const refresh = () => draw()
  document.fonts.addEventListener('loadingdone', refresh)
  return () => {
    unsub()
    document.fonts.removeEventListener('loadingdone', refresh)
    sources.forEach(release)
    sources.clear()
    textBounds.clear()
  }
}

// Recheck readiness after each event. A loaded frame may still be seeking,
// and a source can leave the window while a snapshot is pending.
async function waitForFrame(entries: Entry[], signal?: AbortSignal) {
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  let timer: number | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (signal?.aborted) return reject(signal.reason)
        const failed = entries.find((e) => e.events.signal.aborted)
        if (failed) return reject(failed.events.signal.reason)
        if (entries.every(ready)) document.fonts.ready.then(() => resolve(), reject)
      }
      for (const { source, events } of entries) {
        events.signal.addEventListener('abort', check, options)
        for (const name of ['load', 'loadeddata', 'seeked'])
          source.addEventListener(name, check, options)
      }
      signal?.addEventListener('abort', check, options)
      timer = window.setTimeout(() => {
        reject(
          new Error(t('素材加载超时，请检查源文件', 'Media loading timed out. Check the source files.')),
        )
      }, 20000)
      check()
    })
  } finally {
    clearTimeout(timer)
    listeners.abort()
  }
}

function visibleSources() {
  return [...sources.values()].filter((entry) => entry.visible)
}

export async function grabStill(clip?: Clip) {
  pause()
  const { time, project } = current()
  const asset = clip && project.assets.find((a) => a.id === clip.asset)
  if (clip && (asset?.kind !== 'video' || time < clip.start || time > end(clip)))
    throw new Error(t('请将播放头移到选中的视频内', 'Move the playhead inside the selected video.'))
  draw()
  // The requested clip can be hidden or end exactly at the playhead.
  const cached = clip && sources.get(clip.id)
  const entry = cached ?? (asset && load(asset))
  let target = canvas
  try {
    if (entry && clip && !cached) align(entry, clip, time, false)
    await waitForFrame(entry ? [entry] : visibleSources())
    if (current().project !== project || current().time !== time || current().playing)
      throw new Error(t('画面已改变，请重新选帧', 'The frame changed. Select it again.'))
    const el = entry?.source
    if (el instanceof HTMLVideoElement) {
      target = document.createElement('canvas')
      target.width = el.videoWidth
      target.height = el.videoHeight
      target.getContext('2d')!.drawImage(el, 0, 0)
    } else draw()
  } finally {
    if (entry && !cached) release(entry)
  }
  return new Promise<Blob>((resolve, reject) =>
    target.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(t('无法保存画面', 'Cannot save the frame.')))),
      'image/png',
    ),
  )
}

// Align both sides of a transition without moving the editor playhead for every frame.
async function offlineFrame(time: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const { project } = current()
  const layers = syncSources(project, time, false)
  await waitForFrame(visibleSources(), signal)
  signal.throwIfAborted()
  paintLayers(project, layers)
}

export async function renderFile(
  format: ExportFormat,
  size: number,
  signal: AbortSignal,
  onProgress: (n: number) => void,
  range?: { start: number; end: number },
  fps = 30,
  quality = 1,
  mode: ExportMode = 'auto',
  onMode?: (mode: 'offline' | 'realtime') => void,
) {
  const { time, project } = current()
  const previewResolution = resolution
  const startAt = range?.start ?? 0
  const stopAt = range?.end ?? duration(project)
  const interval = { start: startAt, end: stopAt }
  if (current().busy || current().exporting)
    throw new Error(t('请等待当前任务完成', 'Wait for the current task to finish.'))
  signal.throwIfAborted()
  const cancel = new AbortController()
  const task = AbortSignal.any([signal, cancel.signal])
  try {
    update({ exporting: true, playing: false })
    if (format === 'wav') {
      onProgress(0)
      const buffer = await mixProjectAudio(project, interval, 48000, task)
      task.throwIfAborted()
      const file = mixedWav(buffer, project.name)
      onProgress(1)
      return file
    }
    let offline = format === 'gif'
    let fallback = false
    if (format !== 'gif' && mode !== 'realtime') {
      const [w, h] = dimensions(project.ratio, size)
      const config = (await interruptible(probeOfflineFormats(w, h, fps, quality), task))[format]
      task.throwIfAborted()
      fallback = !!config && mode === 'auto' && availableFormats(w, h, fps, quality).includes(format)
      offline = !!config && (!!config.audio || !fallback || !hasProjectAudio(project, interval))
      if (!offline && mode === 'offline')
        throw new Error(
          t('当前浏览器不支持此格式的离线导出', 'Offline export is unavailable for this format.'),
        )
    }
    resolution = size
    rendering = { stopAt, offline, cancel }
    if (format === 'gif') {
      await offlineFrame(startAt, task)
      return await encodeGif(
        canvas,
        stopAt - startAt,
        fps,
        task,
        (offset) => offlineFrame(startAt + offset, task),
        onProgress,
      )
    }
    if (offline) {
      onMode?.('offline')
      await offlineFrame(startAt, task)
      let produced = false
      try {
        return await exportWebCodecs({
          canvas,
          project,
          range: interval,
          format,
          fps,
          quality,
          signal: task,
          drawFrame: offlineFrame,
          onProgress(progress) {
            if (progress > 0) produced = true
            onProgress(progress)
          },
        })
      } catch (error) {
        task.throwIfAborted()
        if (produced || !fallback) throw error
        rendering.offline = false
      }
    }
    onMode?.('realtime')
    seek(startAt)
    await initSound()
    draw()
    // Warm just the first window. Subsequent draws advance it through the range.
    await waitForFrame([...sources.values()], task)
    task.throwIfAborted()
    draw()
    return await exportVideo({
      canvas,
      audio: mix.stream,
      duration: stopAt - startAt,
      fps,
      quality,
      format,
      signal: task,
      onProgress,
      start: async () => animate(stopAt),
      stop: pause,
    })
  } finally {
    rendering = undefined
    resolution = previewResolution
    update({ exporting: false, playing: false, time })
    if (format !== 'wav') draw()
  }
}
