import { t } from './i18n'
import { clamp, makeClip, uid, type Project, type Track, type Asset } from './model'
import { captionTrack, sentences, timeScript, type Line, type Span } from './scriptTiming'
import { mixProjectAudio } from './webcodecs'

// Mix the timeline, including clip offsets, speed and gain, at Whisper's input rate.
export async function speechSamples(
  p: Project,
  range: Span,
  clipId: string | undefined,
  signal: AbortSignal,
) {
  const source = clipId ? { ...p, clips: p.clips.filter((c) => c.id === clipId) } : p
  const buffer = await mixProjectAudio(source, range, 16000, signal)
  signal.throwIfAborted()
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  return Float32Array.from(left, (x, i) => (x + right[i]) * 0.5)
}

export function speechLines(segments: (Span & { text: string })[], range: Span): Line[] {
  const lines: Line[] = []
  for (const segment of segments) {
    const start = Math.max(range.start, range.start + segment.start)
    const end = Math.min(range.end, range.start + segment.end)
    const text = segment.text.trim()
    if (!text || !(end > start)) continue
    const split = timeScript(sentences(text, false), [{ start, end }])
    if (split.length) lines.push(...split)
    else lines.push({ text, start, length: end - start })
  }
  return lines
}

export function textResult(p: Project, lines: Line[], title: string) {
  const { tracks, clips, first } = captionTrack(p, lines)
  tracks[0].name = title
  for (const c of clips.slice(p.clips.length)) {
    const longest = Math.max(...c.text.split('\n').map((s) => Array.from(s).length))
    c.size = Math.max(12, Math.min(c.size, Math.floor(1120 / longest)))
  }
  return { tracks, clips, first }
}

// Keep pauses. Only compress a recording if it would run into the next cue or past the end.
export function fitSpeech(lines: Line[], durations: number[]) {
  if (!lines.length || lines.length !== durations.length)
    throw new Error(t('配音与字幕数量不符', 'Voice and caption counts differ.'))
  return lines.map((line, i) => {
    const available = lines[i + 1] ? lines[i + 1].start - line.start : line.length
    const seconds = durations[i]
    // Subtracting decimal cue times can leave a slot fractionally short at exactly 4×.
    if (!(available > 0 && Number.isFinite(seconds) && seconds > 0 && seconds <= 4 * available + 1e-7))
      throw new Error(
        t(
          '第 ' + (i + 1) + ' 句配音放不下，请缩短文字或延长字幕。',
          'Voice line ' + (i + 1) + ' does not fit. Shorten the text or extend the caption.',
        ),
      )
    const rate = clamp(seconds / available, 1, 4)
    return { start: line.start, rate, length: Math.min(available, seconds) }
  })
}

export function voiceResult(p: Project, lines: Line[], assets: Asset[]) {
  const plan = fitSpeech(
    lines,
    assets.map((a) => a.duration),
  )
  const track: Track = { id: uid(), kind: 'audio', name: t('AI 配音', 'AI voice-over') }
  const speech = plan.map(({ start, length, rate }, i) =>
    makeClip(track.id, start, length, {
      asset: assets[i].id,
      rate,
    }),
  )
  return {
    tracks: [...p.tracks, track],
    clips: [...p.clips, ...speech],
    assets: [...p.assets, ...assets],
    first: speech[0],
  }
}
