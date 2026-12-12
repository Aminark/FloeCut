import { t } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, BookmarkPlus, LoaderCircle, Play, RotateCcw, Scissors, Square } from 'lucide-react'
import { decodeSound } from './audio'
import { commit, current, seek, selected, tell, update, useEditor } from './editor'
import {
  analyzeSpeech,
  buildDuckingKeyframes,
  detectSpeech,
  duckingDefaults,
  duckingEdits,
  duckingSummary,
} from './ducking'
import type { Keyframe } from './keyframes'
import { end, frame, lockedTrack, timecode, type Clip, type Asset } from './model'
import { Select, Slider, Tool } from './ui'
import { laneName } from './trackTools'
import {
  accents,
  alignPhotos,
  beatGrid,
  beatMarkers,
  closePauses,
  envelope,
  findPauses,
  splitBeats,
  type Pause,
  type Signal,
} from './roughAudio'
import './roughcut.css'

type Source = { clip: Clip; asset: Asset }
type Scan = { pcm: AudioBuffer; signal: Signal }

export function RoughCut({ quick }: { quick?: { beats: boolean } } = {}) {
  const p = useEditor((s) => s.project)
  const active = useEditor(selected)
  const [tab, setTab] = useState<'silence' | 'beats' | 'duck'>(quick?.beats ? 'beats' : 'silence')
  const beats = tab === 'beats'
  useEffect(() => {
    if (quick) setTab(quick.beats ? 'beats' : 'silence')
  }, [quick])
  const choices = p.clips
    .flatMap((clip) => {
      const asset = p.assets.find((a) => a.id === clip.asset)
      return asset && asset.kind !== 'image' ? [{ clip, asset }] : []
    })
    .sort((a, b) => a.clip.start - b.clip.start)
  const source =
    choices.find((s) => s.clip === active) ??
    choices.find((s) => s.asset.kind === (beats ? 'audio' : 'video')) ??
    choices[0]
  return (
    <section className="rough">
      <div className="rough-tabs">
        <button aria-pressed={tab === 'silence'} onClick={() => setTab('silence')}>
          {t('剪掉静音', 'Cut silence')}
        </button>
        <button aria-pressed={beats} onClick={() => setTab('beats')}>
          {t('音乐卡点', 'Sync to beats')}
        </button>
        <button aria-pressed={tab === 'duck'} onClick={() => setTab('duck')}>
          {t('自动闪避', 'Auto duck')}
        </button>
      </div>
      {tab === 'duck' ? (
        <DuckPanel key={p.id} choices={choices} />
      ) : !source ? (
        <p>
          {beats
            ? t(
                '先把音乐放上时间线，再来按节奏分割画面。',
                'Add music to the timeline to cut video to the beat.',
              )
            : t(
                '先把带声音的视频或音频放上时间线，再来检查说话时的停顿。',
                'Add audio or a video with sound to the timeline to find pauses in speech.',
              )}
        </p>
      ) : (
        <>
          <Select
            aria-label={t('分析片段', 'Clip to analyze')}
            value={source.clip.id}
            onChange={(e) => {
              const choice = choices.find((s) => s.clip.id === e.target.value)
              if (choice) {
                update({ selection: choice.clip.id, group: [] })
                seek(choice.clip.start)
              }
            }}
          >
            {choices.map(({ clip, asset }) => (
              <option key={clip.id} value={clip.id}>
                {timecode(clip.start, false)} · {asset.name}
              </option>
            ))}
          </Select>
          <Analysis
            key={[
              p.id,
              source.clip.id,
              source.asset.id,
              source.clip.offset,
              source.clip.rate,
              source.clip.length,
            ].join(':')}
            {...source}
            beats={beats}
          />
        </>
      )}
    </section>
  )
}

type DuckScan = Awaited<ReturnType<typeof analyzeSpeech>> & { sources: Source[] }

function DuckPanel({ choices }: { choices: Source[] }) {
  const p = useEditor((s) => s.project)
  const busy = useEditor((s) => s.busy || s.exporting)
  const [options, setOptions] = useState(duckingDefaults)
  const [scan, setScan] = useState<DuckScan>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const lanes = p.tracks
    .map((track) => ({
      id: 'track:' + track.id,
      label: t('整轨 · ', 'Track · ') + laneName(p.tracks, track),
      items: choices.filter((s) => s.clip.track === track.id),
    }))
    .filter((lane) => lane.items.length)
  const clips = choices.map((item) => {
    const track = p.tracks.find((t) => t.id === item.clip.track)
    return {
      id: 'clip:' + item.clip.id,
      label: [item.asset.name, timecode(item.clip.start), track && laneName(p.tracks, track)]
        .filter(Boolean)
        .join(' · '),
      items: [item],
    }
  })
  const scopes = [...lanes, ...clips]
  const music = scopes.filter((scope) => scope.items.every((s) => s.asset.kind === 'audio'))
  function audible({ clip }: Source) {
    const lane = p.tracks.find((t) => t.id === clip.track)
    return clip.volume > 0 && !lane?.muted && !lane?.hidden
  }
  function named({ clip, asset }: Source, name: RegExp) {
    return name.test(asset.name) || name.test(p.tracks.find((t) => t.id === clip.track)?.name ?? '')
  }
  const voice = (s: Source) => named(s, /旁白|配音|人声|voice[ -]?over|narration/i)
  const audio = choices.filter((s) => s.asset.kind === 'audio')
  const available = audio.filter((s) => audible(s) && !lockedTrack(p, s.clip))
  const bgm =
    available.find((s) => !voice(s) && (s.clip.track === 'music' || named(s, /配乐|音乐|bgm|music/i))) ??
    available.find((s) => !voice(s)) ??
    audio.find((s) => !voice(s)) ??
    available[0] ??
    audio[0]
  const others = choices.filter((s) => s !== bgm && audible(s))
  const speech = others.find(voice) ?? others.find((s) => s.asset.kind === 'video') ?? others[0]
  const [targetId, pickTarget] = useState(() => bgm && 'clip:' + bgm.clip.id)
  const [sourceId, pickSource] = useState(() => speech && 'clip:' + speech.clip.id)
  const target =
    music.find((scope) => scope.id === targetId) ?? clips.find((scope) => scope.items[0] === bgm)
  const source =
    scopes.find((scope) => scope.id === sourceId) ?? clips.find((scope) => scope.items[0] === speech)
  const targets = target?.items.map((s) => s.clip) ?? []
  const sources = source?.items.filter(audible) ?? []
  const locked = targets.some((c) => lockedTrack(p, c))
  const conflict = source?.items.some((s) => targets.includes(s.clip))
  // Invalidate a scan after a trim, mute, source replacement, or track edit.
  const result =
    scan &&
    scan.sources.length === sources.length &&
    sources.every((s, i) => s.clip === scan.sources[i].clip && s.asset === scan.sources[i].asset)
      ? scan
      : undefined
  const spans = useMemo(
    () => (result ? detectSpeech(result.signals, options) : []),
    [result, options.threshold, options.hold],
  )
  const audibleTargets = targets.filter((c) => c.volume > 0)
  const summary = duckingSummary(audibleTargets, spans)
  const preview = new Map<Clip, Keyframe[]>()
  if (summary.count && !conflict && !locked) {
    for (const c of audibleTargets) {
      const keys = buildDuckingKeyframes(c, spans, options)
      if (keys.length && keys !== c.keyframes) preview.set(c, keys)
    }
  }
  let issue = ''
  if (locked) issue = t('请先解锁目标轨道。', 'Unlock the target track first.')
  else if (choices.length === 1)
    issue = t('请再添加一个带人声的音频或视频片段。', 'Add a separate audio or video clip with speech.')
  else if (conflict)
    issue = t('人声来源不能包含目标音乐。', 'Choose speech and music on separate clips.')
  else if (!sources.length)
    issue = t('请选择有声音的人声片段或轨道。', 'Choose an audible speech clip or track.')
  else if (!audibleTargets.length) issue = t('目标音量为零。', 'The target volume is zero.')

  async function analyze() {
    update({ playing: false })
    setError('')
    setScan(undefined)
    setWorking(true)
    const task = new AbortController()
    controller.current = task
    try {
      const data = await analyzeSpeech(sources, task.signal)
      if (task.signal.aborted) return
      if (data.signals.length) setScan({ ...data, sources })
      else
        setError(
          t(
            '无法解码人声，请检查素材是否包含支持的音轨。',
            'Could not decode speech. Check for a supported audio track.',
          ),
        )
    } catch {
      if (!task.signal.aborted) setError(t('分析人声失败。', 'Could not analyze speech.'))
    } finally {
      if (!task.signal.aborted) setWorking(false)
    }
  }

  function apply(reset: boolean) {
    const state = current()
    if (state.busy || state.exporting || working || state.project !== p || locked || (!reset && issue))
      return
    const clips = duckingEdits(p, targets, reset ? undefined : preview)
    if (!clips) return tell(t('目标音量未改变', 'Target volume unchanged'))
    update({ playing: false })
    commit({ clips })
    tell(
      reset
        ? t('已重置目标音量', 'Target volume reset')
        : t('已应用闪避关键帧', 'Ducking keyframes applied'),
    )
  }

  function picker(
    label: string,
    list: typeof scopes,
    value: string | undefined,
    pick: (id: string) => void,
  ) {
    return (
      <div className="rough-field duck-picker">
        <span>{label}</span>
        <Select
          aria-label={label}
          value={value ?? ''}
          disabled={working}
          onChange={(e) => {
            setError('')
            pick(e.target.value)
          }}
        >
          {!value && (
            <option value="" disabled>
              {t('选择片段或轨道', 'Choose clip or track')}
            </option>
          )}
          {list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      </div>
    )
  }

  if (!target)
    return <p>{t('请在时间线上添加人声和背景音乐。', 'Add speech and a music clip to the timeline.')}</p>
  const sliders = [
    ['duckLevel', t('闪避音量', 'Duck level'), 0, 90, 1, '%'],
    ['threshold', t('人声阈值', 'Threshold'), -70, -12, 1, 'dB'],
    ['attack', t('淡降', 'Attack'), 0.05, 2, 0.05, t('秒', 's')],
    ['release', t('回升', 'Release'), 0.05, 3, 0.05, t('秒', 's')],
    ['hold', t('连接停顿', 'Hold'), 0, 3, 0.05, t('秒', 's')],
  ] as const
  return (
    <div className="duck-panel">
      {picker(t('人声来源', 'Speech source'), scopes, source?.id, pickSource)}
      {picker(t('目标音乐', 'Target music'), music, target.id, pickTarget)}
      <p>
        {issue ||
          t(
            '来源音量超过阈值时，音乐降至原音量的指定比例。短暂停顿时保持低音量。',
            'When the source exceeds the threshold, music drops to a percentage of its base volume. Hold bridges short pauses.',
          )}
      </p>
      {sliders.map(([key, label, min, max, step, unit]) => (
        <Slider
          key={key}
          label={label}
          min={min}
          max={max}
          step={step}
          unit={unit}
          value={options[key]}
          onChange={(v) => setOptions({ ...options, [key]: v })}
        />
      ))}
      <button className="import" onClick={analyze} disabled={busy || working || !!issue}>
        {working ? <LoaderCircle className="spin" /> : <AudioLines />}
        {working
          ? t('正在分析人声', 'Analyzing speech')
          : t('分析人声并预览', 'Analyze speech & preview')}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && !issue && (
        <div className="duck-preview" role="status">
          <span>{t(`检测到 ${spans.length} 段人声`, `Speech segments · ${spans.length}`)}</span>
          {preview.size ? (
            <>
              <DuckCurve targets={audibleTargets} preview={preview} />
              <span>
                {t(
                  `覆盖音乐 ${summary.seconds.toFixed(2)} 秒`,
                  `Music covered · ${summary.seconds.toFixed(2)} s`,
                )}{' '}
                · {Math.round(summary.coverage * 100)}%
              </span>
            </>
          ) : (
            <p>
              {spans.length
                ? t('人声与音乐没有重叠。', 'Speech and music do not overlap.')
                : t('未检测到人声，请尝试降低阈值。', 'No speech detected. Try a lower threshold.')}
            </p>
          )}
          {!!result.skipped && (
            <p>
              {t(
                `已跳过 ${result.skipped} 个无法解码的片段。`,
                `Undecodable clips skipped · ${result.skipped}`,
              )}
            </p>
          )}
        </div>
      )}
      {targets.some((c) => c.keyframes?.length) && (
        <p>
          {t(
            '应用或重置将替换目标音量关键帧，其他属性保留。',
            'Apply or reset replaces target volume keyframes and keeps other properties.',
          )}
        </p>
      )}
      <button
        className="primary"
        disabled={busy || working || !!issue || !preview.size}
        onClick={() => apply(false)}
      >
        {t('应用闪避关键帧', 'Apply ducking keyframes')}
      </button>
      <button
        className="duck-reset"
        disabled={
          busy ||
          working ||
          locked ||
          !targets.some((c) => c.keyframes?.some((k) => k.volume !== c.volume))
        }
        onClick={() => apply(true)}
      >
        <RotateCcw />
        {t('重置目标音量', 'Reset target volume')}
      </button>
    </div>
  )
}

function DuckCurve({ targets, preview }: { targets: Clip[]; preview: Map<Clip, Keyframe[]> }) {
  const from = targets[0].start
  const length = end(targets.at(-1)!) - from
  const x = (time: number) => ((time - from) * 256) / length
  return (
    <button
      className="rough-map"
      title={t('点击音量曲线定位', 'Click the volume curve to seek')}
      onClick={(e) => {
        const bounds = e.currentTarget.getBoundingClientRect()
        seek(from + (e.detail ? (e.clientX - bounds.left) / bounds.width : 0) * length)
      }}
    >
      <svg viewBox="0 0 256 44" preserveAspectRatio="none" aria-hidden="true">
        {targets.map((c) => {
          const points = preview.get(c) ?? c.keyframes ?? []
          const y = (volume: number) => 39 - 34 * Math.min(1, volume / c.volume)
          const path = points.map((k) => `L${x(c.start + k.time)} ${y(k.volume)}`).join('')
          return (
            <path
              key={c.id}
              fill="none"
              stroke={preview.has(c) ? '#51cbb3' : '#9594a6'}
              strokeWidth="2"
              d={`M${x(c.start)} ${y(points[0]?.volume ?? c.volume)}${path}L${x(end(c))} ${y(points.at(-1)?.volume ?? c.volume)}`}
            />
          )
        })}
      </svg>
    </button>
  )
}

function Analysis({ clip, asset, beats }: Source & { beats: boolean }) {
  const busy = useEditor((s) => s.busy || s.exporting)
  const [scan, setScan] = useState<Scan>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [manual, setManual] = useState(false)
  const trackLocked = useEditor((s) => lockedTrack(s.project, clip))
  const disposed = useRef(false)
  useEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
    }
  }, [])
  async function analyze() {
    update({ playing: false })
    setError('')
    setWorking(true)
    try {
      const pcm = await decodeSound(asset)
      if (!disposed.current) setScan({ pcm, signal: envelope(pcm, clip) })
    } catch (e) {
      setError(e instanceof Error ? e.message : t('解析原声失败', 'Could not analyze source audio'))
    } finally {
      setWorking(false)
    }
  }
  if (trackLocked && !beats)
    return <p>{t('这条轨道已锁定，解锁后才能剪掉静音。', 'Unlock this track to cut silence.')}</p>
  return (
    <>
      {beats && (
        <div className="rough-field">
          <span>{t('打点方式', 'Beat source')}</span>
          <Select
            aria-label={t('打点方式', 'Beat source')}
            value={manual ? 'manual' : 'detect'}
            onChange={(e) => setManual(e.target.value === 'manual')}
          >
            <option value="detect">{t('检测重拍', 'Detect beats')}</option>
            <option value="manual">{t('固定 BPM', 'Fixed BPM')}</option>
          </Select>
        </div>
      )}
      {!scan && !(beats && manual) ? (
        <>
          <p>
            {beats
              ? t(
                  '检测原声中的鼓点和重音，标在时间线上或按节奏切换镜头。',
                  'Find beats and accents to mark the timeline or cut clips to the rhythm.',
                )
              : t(
                  '找出原声里持续的低音量段，试听并勾选要剪掉的部分。',
                  'Find quiet passages, preview the edits and select the parts to remove.',
                )}{' '}
            {t(
              '只分析所选片段，音量调整不影响结果。',
              'Only the selected clip’s original audio is analyzed. Volume adjustments have no effect.',
            )}
          </p>
          <button className="import" disabled={busy || working} onClick={analyze}>
            {working ? (
              <>
                <LoaderCircle className="spin" />
                {t('正在分析原声', 'Analyzing audio')}
              </>
            ) : (
              <>
                <AudioLines />
                {beats ? t('分析节拍', 'Analyze beats') : t('检测静音', 'Detect silence')}
              </>
            )}
          </button>
          {error && <p role="alert">{error}</p>}
        </>
      ) : beats ? (
        <BeatPanel clip={clip} scan={scan} manual={manual} />
      ) : (
        scan && <SilencePanel scan={scan} clip={clip} />
      )}
    </>
  )
}

function WaveMap({
  signal,
  clip,
  cuts = [],
  beats = [],
}: {
  signal?: Signal
  clip: Clip
  cuts?: Pause[]
  beats?: number[]
}) {
  const path = useMemo(() => {
    if (!signal) return ''
    const bars = new Float32Array(128)
    signal.levels.forEach((volume, i) => {
      const col = Math.min(127, Math.floor((i * 128) / (clip.length * 100)))
      bars[col] = Math.max(bars[col], volume)
    })
    const peak = Math.max(0.02, ...bars)
    return Array.from(bars, (v, i) => {
      const h = Math.max(1, Math.round(20 * Math.sqrt(v / peak)))
      return 'M' + (i * 2 + 1) + ' ' + (22 - h) + 'v' + h * 2
    }).join('')
  }, [clip.length, signal])
  const x = (t: number) => (t * 256) / clip.length
  return (
    <button
      className="rough-map"
      title={t('点击波形定位', 'Click the waveform to seek')}
      onClick={(e) => {
        const bounds = e.currentTarget.getBoundingClientRect()
        seek(clip.start + (e.detail ? (e.clientX - bounds.left) / bounds.width : 0) * clip.length)
      }}
    >
      <svg viewBox="0 0 256 44" preserveAspectRatio="none" aria-hidden="true">
        <path d={path || 'M0 22h256'} stroke="#51cbb3" strokeWidth="1.25" />
        {cuts.map((c) => (
          <rect
            key={c.start}
            x={x(c.start)}
            width={Math.max(1, x(c.stop - c.start))}
            height="44"
            fill="#fb8b8077"
          />
        ))}
        <path
          d={beats.map((t) => 'M' + x(t - clip.start) + ' 0v44').join('')}
          stroke="#ddceff"
          strokeWidth="1.5"
        />
      </svg>
    </button>
  )
}

function SilencePanel({ scan, clip }: { scan: Scan; clip: Clip }) {
  const p = useEditor((s) => s.project)
  const busy = useEditor((s) => s.busy || s.exporting)
  const [db, threshold] = useState(-38)
  const [minimum, setMinimum] = useState(0.45)
  const [edge, setEdge] = useState(0.1)
  const [keep, setKeep] = useState<number[]>([])
  const [listening, setListening] = useState<number>()
  const preview = useRef<AudioContext | null>(null)
  const cuts = useMemo(() => findPauses(scan.signal, db, minimum, edge), [scan, db, minimum, edge])
  const chosen = cuts.filter((c) => !keep.includes(c.start))
  const seconds = chosen.reduce((sum, c) => sum + c.stop - c.start, 0)
  function stop() {
    void preview.current?.close()
    preview.current = null
    setListening(undefined)
  }
  useEffect(() => {
    const unsubscribe = useEditor.subscribe((s) => {
      if (preview.current && (s.playing || s.exporting || s.busy)) stop()
    })
    return () => {
      unsubscribe()
      stop()
    }
  }, [cuts, clip.start])
  function audition(cut: Pause) {
    stop()
    if (cut.start === listening) return
    seek(clip.start + cut.start)
    try {
      const context = new AudioContext()
      preview.current = context
      setListening(cut.start)
      let at = context.currentTime
      const before = Math.max(0, cut.start - 1)
      const after = Math.min(scan.signal.length, cut.stop + 1)
      for (const [from, to] of [
        [before, cut.start],
        [cut.stop, after],
      ]) {
        if (to <= from) continue
        const source = context.createBufferSource()
        source.buffer = scan.pcm
        source.playbackRate.value = clip.rate
        source.connect(context.destination)
        source.start(at, clip.offset + from * clip.rate, (to - from) * clip.rate)
        at += to - from
        if (to === after || cut.stop >= after)
          source.onended = () => {
            if (preview.current === context) stop()
          }
      }
    } catch {
      stop()
      tell(
        t(
          '无法播放原声，请检查浏览器的音频设置',
          'Cannot play the source audio. Check your browser’s audio settings.',
        ),
      )
    }
  }
  function apply() {
    stop()
    const clips = closePauses(p, clip, chosen)
    if (!clips)
      return tell(
        t(
          '请保留至少一帧声音，并检查轨道是否锁定',
          'Keep at least one frame of audio and make sure the track is unlocked',
        ),
      )
    commit({ clips }, clip.id)
    update({ group: [] })
    seek(clip.start + Math.max(0, chosen[0].start - 0.5))
    tell(
      t(
        `已合拢 ${chosen.length} 处，缩短 ${seconds.toFixed(2)} 秒`,
        `Closed ${chosen.length} ${chosen.length === 1 ? 'gap' : 'gaps'}, trimmed ${seconds.toFixed(2)} s`,
      ),
    )
  }
  return (
    <>
      <WaveMap signal={scan.signal} clip={clip} cuts={chosen} />
      <Slider
        label={t('静音阈值', 'Threshold')}
        value={db}
        min={-70}
        max={-12}
        unit="dB"
        onChange={(v) => {
          threshold(v)
          setKeep([])
        }}
      />
      <Slider
        label={t('最短停顿', 'Min pause')}
        value={minimum}
        min={0.1}
        max={3}
        step={0.05}
        unit="s"
        onChange={(v) => {
          setMinimum(v)
          setKeep([])
        }}
      />
      <Slider
        label={t('两侧留白', 'Padding')}
        value={edge}
        min={0}
        max={0.5}
        step={0.01}
        unit="s"
        onChange={(v) => {
          setEdge(v)
          setKeep([])
        }}
      />
      {!cuts.length ? (
        <p>
          {t(
            '没有可剪的停顿。可调高阈值、缩短停顿或减少留白。整段静音会保留。',
            'No pauses to cut. Raise the threshold, shorten the minimum pause or reduce padding. Entirely silent clips are kept.',
          )}
        </p>
      ) : (
        <>
          <div className="rough-field">
            <span role="status">
              {t(
                `已选 ${chosen.length}/${cuts.length} 处 · 减少 ${seconds.toFixed(2)} 秒`,
                `${chosen.length}/${cuts.length} selected · −${seconds.toFixed(2)} s`,
              )}
            </span>
            <button
              onClick={() => setKeep(chosen.length === cuts.length ? cuts.map((c) => c.start) : [])}
            >
              {chosen.length === cuts.length ? t('全不选', 'Clear') : t('全选', 'All')}
            </button>
          </div>
          <div className="rough-list">
            {cuts.map((c) => (
              <div key={c.start}>
                <input
                  type="checkbox"
                  aria-label={t(
                    `剪掉 ${timecode(clip.start + c.start)} 处的静音`,
                    `Cut silence at ${timecode(clip.start + c.start)}`,
                  )}
                  checked={!keep.includes(c.start)}
                  onChange={(e) =>
                    setKeep(e.target.checked ? keep.filter((t) => t !== c.start) : [...keep, c.start])
                  }
                />
                <button
                  title={t('定位到静音起点', 'Jump to start of silence')}
                  onClick={() => {
                    stop()
                    seek(clip.start + c.start)
                  }}
                >
                  {timecode(clip.start + c.start)}
                  <span>{(c.stop - c.start).toFixed(2)} s</span>
                </button>
                <Tool
                  title={
                    listening === c.start
                      ? t('停止试听', 'Stop preview')
                      : t('试听剪掉此处后的原声', 'Preview audio with this pause removed')
                  }
                  disabled={busy}
                  onClick={() => audition(c)}
                >
                  {listening === c.start ? <Square /> : <Play />}
                </Tool>
              </div>
            ))}
          </div>
          <p>
            {t(
              '点时间定位，播放键试听单处剪后原声。只合拢当前轨，其他轨道位置不变。',
              'Click a time to jump or press play to preview one cut. Gaps close on this track only.',
            )}
          </p>
          <button className="primary" onClick={apply} disabled={busy || !chosen.length}>
            <Scissors />
            {t('剪掉所选静音', 'Cut selected pauses')}
          </button>
        </>
      )}
    </>
  )
}

function BeatPanel({ scan, clip, manual }: { scan?: Scan; clip: Clip; manual: boolean }) {
  const p = useEditor((s) => s.project)
  const busy = useEditor((s) => s.busy || s.exporting)
  const [sense, sensitivity] = useState(55)
  const [bpm, setBpm] = useState(120)
  const [offset, setOffset] = useState(0)
  const [step, setStep] = useState(2)
  const [target, setTarget] = useState('')
  const tracks = p.tracks.filter((t) => t.kind === 'visual')
  const lane =
    tracks.find((t) => t.id === target) ??
    tracks.find((t) => !t.locked && p.clips.some((c) => c.track === t.id)) ??
    tracks[0]
  const hits = useMemo(
    () => (manual ? beatGrid(clip.length, bpm, offset) : scan ? accents(scan.signal, sense) : []),
    [manual, clip.length, bpm, offset, scan, sense],
  )
  const beats = hits
    .filter((_, i) => i % step === 0)
    .map((t) => frame(clip.start + t))
    .filter((t) => t >= clip.start - 1e-6 && t < end(clip))
  const photos = alignPhotos(p, lane.id, beats)
  function mark() {
    const markers = beatMarkers(p.markers, beats)
    if (markers.length === p.markers.length)
      return tell(t('这些节拍已有标记', 'These beats are already marked'))
    commit({ markers })
    tell(
      t(
        `已新增 ${markers.length - p.markers.length} 个节拍标记`,
        `Beat markers added · ${markers.length - p.markers.length}`,
      ),
    )
  }
  function divide() {
    const clips = splitBeats(p, lane.id, beats)
    const count = clips.length - p.clips.length
    if (!count)
      return tell(
        t(
          '所选轨道没有可分割的节拍，请检查时间范围',
          'No beats to split on this track. Check the time range.',
        ),
      )
    update({ playing: false, group: [] })
    commit({ clips })
    tell(t(`已按节拍分割 ${count} 处`, `Cuts on beats · ${count}`))
  }
  return (
    <>
      <WaveMap clip={clip} signal={scan?.signal} beats={beats} />
      {manual ? (
        <>
          <Slider label="BPM" min={30} max={240} value={bpm} onChange={setBpm} />
          <Slider
            label={t('首拍偏移', 'First beat')}
            min={0}
            max={2}
            step={0.01}
            value={offset}
            unit="s"
            onChange={setOffset}
          />
        </>
      ) : (
        <Slider
          label={t('灵敏度', 'Sensitivity')}
          min={0}
          max={100}
          value={sense}
          onChange={sensitivity}
        />
      )}
      <div className="rough-field">
        <span>{t('取点间隔', 'Interval')}</span>
        <Select
          aria-label={t('取点间隔', 'Interval')}
          value={step}
          onChange={(e) => setStep(+e.target.value)}
        >
          {[1, 2, 4, 8].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? t('每拍', 'Every beat') : t(`每 ${n} 拍`, `Every ${n} beats`)}
            </option>
          ))}
        </Select>
        <span role="status">
          {t(`${beats.length} 个点`, `${beats.length} ${beats.length === 1 ? 'beat' : 'beats'}`)}
        </span>
      </div>
      {!beats.length ? (
        <p>
          {manual
            ? t('请减小首拍偏移。', 'Reduce the first beat offset.')
            : t(
                '未找到重拍，可提高灵敏度或改用固定 BPM。',
                'No beats found. Increase sensitivity or use a fixed BPM.',
              )}
        </p>
      ) : (
        <>
          <button className="import" disabled={busy} onClick={mark}>
            <BookmarkPlus />
            {t('添加节拍标记', 'Add beat markers')}
          </button>
          <div className="rough-field">
            <span>{t('画面轨道', 'Video track')}</span>
            <Select
              aria-label={t('画面轨道', 'Video track')}
              value={lane.id}
              onChange={(e) => setTarget(e.target.value)}
            >
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {laneName(p.tracks, track)} · {t('片段 ', 'Clips ')}
                  {p.clips.filter((c) => track.id === c.track).length}
                  {track.locked && t('（已锁定）', ' (locked)')}
                </option>
              ))}
            </Select>
          </div>
          <div className="rough-actions">
            <button className="secondary" disabled={busy || lane.locked} onClick={divide}>
              {t('按拍分割', 'Split on beats')}
            </button>
            <button
              className="primary"
              disabled={busy || !photos}
              onClick={() => {
                if (!photos) return
                update({ playing: false, group: [] })
                commit({ clips: photos })
                tell(t('已将照片切换时间对齐节拍', 'Photo timing synced to the beat'))
              }}
            >
              {t('按拍排照片', 'Sync photos')}
            </button>
          </div>
          <p>
            {lane.locked
              ? t('请先解锁画面轨道。', 'Unlock the video track first.')
              : t(
                  '分割只添加切点。整轨为照片且有足够节拍时，可按原顺序重排时长，首尾不变。',
                  'Splitting only adds cuts. With enough beats, you can retime a photo-only track while keeping the order, start and end.',
                )}
          </p>
        </>
      )}
    </>
  )
}
