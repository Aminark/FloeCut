import { t } from './i18n'

export function gifBudget(width: number, height: number, seconds: number, fps: number) {
  return width * height * Math.ceil(seconds * fps) <= 95_000_000 && seconds <= 30
}

// GIF 的帧间隔按百分之一秒存储。用每帧的累计时间差避免长片累计误差。
export function gifDelay(index: number, fps: number, seconds: number) {
  const tick = (n: number) => Math.round(Math.min(seconds, n / fps) * 100)
  return Math.max(2, tick(index + 1) - tick(index)) * 10
}
export async function encodeGif(
  canvas: HTMLCanvasElement,
  seconds: number,
  fps: number,
  signal: AbortSignal,
  render: (offset: number) => Promise<void>,
  onProgress: (n: number) => void,
) {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc')
  const { width, height } = canvas
  if (!gifBudget(width, height, seconds, fps))
    throw new Error(
      t(
        '动图过大，请缩短选区或降低尺寸和帧率',
        'GIF is too large. Shorten the range or reduce the size and frame rate.',
      ),
    )
  const ctx = canvas.getContext('2d')!
  const gif = GIFEncoder()
  const count = Math.ceil(seconds * fps - 1e-6)
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted()
    await render(i / fps)
    signal.throwIfAborted()
    const { data } = ctx.getImageData(0, 0, width, height)
    const palette = quantize(data, 256, { format: 'rgb444' })
    gif.writeFrame(applyPalette(data, palette, 'rgb444'), width, height, {
      palette,
      delay: gifDelay(i, fps, seconds),
      repeat: 0,
    })
    onProgress((i + 1) / count)
    if (i % 2 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  signal.throwIfAborted()
  gif.finish()
  return new Blob([gif.bytes()], { type: 'image/gif' })
}
