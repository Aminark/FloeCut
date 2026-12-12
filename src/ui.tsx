import { t } from './i18n'
import { ChevronDown, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, CSSProperties, ReactNode, SelectHTMLAttributes } from 'react'
import { beginEdit, finishEdit } from './editor'
import type { Asset } from './model'
import { waveform } from './media'

export function Tool({
  title,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button aria-label={title} title={title} className={'tool ' + className} {...rest}>
      {children}
    </button>
  )
}
export function Select({ children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="select">
      <select {...rest}>{children}</select>
      <ChevronDown size={14} />
    </label>
  )
}
export function Popup({
  children,
  close,
  className = '',
}: {
  children: ReactNode
  close: () => void
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [close])
  return (
    <div className={'menu ' + className} ref={ref}>
      {children}
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal">
        <header>
          <h2>{title}</h2>
          <Tool title={t('关闭', 'Close')} onClick={close}>
            <X />
          </Tool>
        </header>
        {children}
      </div>
    </dialog>
  )
}
type NumberProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (n: number) => void
  unit?: string
  prefix?: string
}
export function Numeric({ label, value, onChange, min, max, unit, prefix, step = 1 }: NumberProps) {
  const [draft, setDraft] = useState<string>()
  function apply() {
    if (draft?.trim() && isFinite(Number(draft))) onChange(Math.min(max, Math.max(min, Number(draft))))
    setDraft(undefined)
  }
  return (
    <label className="numeric">
      {prefix}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft ?? +value.toFixed(2)}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(undefined)
        }}
        onBlur={apply}
      />
      {unit}
    </label>
  )
}
export function Slider(props: NumberProps) {
  const { value, min, max, label, onChange, step = 1 } = props
  return (
    <div className="prop">
      <span>{label}</span>
      <input
        aria-label={label + t('滑块', ' slider')}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': (100 * (value - min)) / (max - min || 1) + '%' } as CSSProperties}
        onPointerDown={beginEdit}
        onPointerUp={finishEdit}
        onPointerCancel={finishEdit}
        onBlur={finishEdit}
        onChange={(e) => onChange(+e.target.value)}
      />
      <Numeric {...props} />
    </div>
  )
}

const waves = new Map<string, Promise<number[]>>()
export function Wave({
  asset,
  offset = 0,
  span = asset.duration,
}: {
  asset: Asset
  offset?: number
  span?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let peaks = asset.peaks
    const canvas = ref.current!
    function paint() {
      if (!peaks?.length) return
      const { width, height } = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio
      canvas.width = Math.min(8192, Math.ceil(width * dpr))
      canvas.height = height * dpr
      const g = canvas.getContext('2d')!
      g.fillStyle = getComputedStyle(canvas).color
      const count = Math.min(3000, Math.ceil(width / 2.6))
      for (let i = 0; i < count; i++) {
        const index = Math.floor(((offset + (span * i) / count) * peaks.length) / asset.duration)
        const val = Math.max(2, canvas.height * (peaks[index] ?? 0))
        g.fillRect(
          (i * canvas.width) / count,
          (canvas.height - val) / 2,
          (canvas.width / count) * 0.73,
          val,
        )
      }
    }
    const ro = new ResizeObserver(paint)
    ro.observe(canvas)
    if (!peaks) {
      if (!waves.has(asset.src))
        waves.set(
          asset.src,
          waveform(asset.src).catch(() => []),
        )
      waves.get(asset.src)!.then((data) => {
        peaks = data
        if (canvas.isConnected) paint()
      })
    }
    paint()
    return () => ro.disconnect()
  }, [asset, offset, span])
  return <canvas className="wave" ref={ref} />
}
