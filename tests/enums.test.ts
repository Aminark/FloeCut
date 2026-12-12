import { afterEach, describe, expect, it, vi } from 'vitest'
import { effects, noEffect, drawMedia } from '../src/effects'
import { language, setLanguage } from '../src/i18n'
import {
  filters,
  lookOptions,
  looks,
  makeClip,
  masks,
  motions,
  normalizeClip,
  sample,
  textMotions,
} from '../src/model'

const initial = language()
afterEach(() => {
  setLanguage(initial)
  vi.unstubAllGlobals()
})

const legacy = {
  look: {
    原片: 'none',
    胶片: 'film',
    海风: 'breeze',
    日落: 'sunset',
    黑白: 'mono',
    褪色: 'fade',
    鲜明: 'vivid',
    暮色: 'dusk',
  },
  motion: { 无: 'none', 渐近: 'zoom-in', 渐远: 'zoom-out', 向左: 'pan-left', 向右: 'pan-right' },
  mask: { 无: 'none', 圆形: 'circle', 圆角: 'rounded', 菱形: 'diamond', 爱心: 'heart' },
  textMotion: {
    无: 'none',
    打字机: 'typewriter',
    浮入: 'rise',
    弹跳: 'bounce',
    滑入: 'slide',
    放大: 'zoom',
  },
}

describe('Clip effect IDs', () => {
  const clip = makeClip('main', 0, 1, { text: '打字机', caption: '海风' })
  for (const [key, aliases] of Object.entries(legacy)) {
    it.each(Object.entries(aliases))(`${key} migrates %s to %s in either language`, (old, id) => {
      for (const locale of ['en', 'zh'] as const) {
        setLanguage(locale)
        const original = { ...clip, [key]: old }
        const next = normalizeClip(original)
        expect(next).toEqual({ ...clip, [key]: id })
        expect(normalizeClip(next)).toEqual(next)
        expect(original).toHaveProperty(key, old)
      }
    })

    it(`rejects unrecognized ${key} values`, () => {
      for (const bad of [null, '', 0, true, ['none'], 'constructor', '__proto__', 'None', '未知']) {
        expect(() => normalizeClip({ ...clip, [key]: bad })).toThrow()
      }
    })
  }

  it('allows absent optional fields but requires look and motion', () => {
    expect(normalizeClip(clip)).toEqual(clip)
    expect(clip).toMatchObject({ look: 'none', motion: 'none' })
    expect(clip.mask).toBeUndefined()
    expect(clip.textMotion).toBeUndefined()
    for (const key of ['look', 'motion']) {
      expect(() => normalizeClip({ ...clip, [key]: undefined })).toThrow()
    }
  })

  it('translates all labels while presets and sample clips keep their IDs', () => {
    const labels = () => [
      ...lookOptions.ids.map(lookOptions.label),
      ...motions.ids.map(motions.label),
      ...masks.ids.map(masks.label),
      ...textMotions.ids.map(textMotions.label),
    ]
    setLanguage('zh')
    expect(labels()).toEqual(Object.values(legacy).flatMap(Object.keys))
    const presets = Object.values(effects())
    setLanguage('en')
    expect(labels().every((label) => /^[A-Za-z ]+$/.test(label))).toBe(true)
    expect(Object.values(effects())).toEqual(presets)
    for (const c of [...sample().clips, ...presets.map((p) => ({ ...clip, ...noEffect, ...p }))]) {
      expect(normalizeClip(c)).toEqual(c)
    }
    for (const look of lookOptions.ids) {
      expect(filters({ ...clip, look })).toBe(looks[look] || 'none')
    }
  })

  it('draws the matching mask for each stable ID', () => {
    vi.stubGlobal('HTMLImageElement', class {})
    const source = { videoWidth: 320, videoHeight: 240 } as HTMLVideoElement
    const paths = {
      none: '',
      circle: 'arc',
      rounded: 'roundRect',
      diamond: 'lineTo',
      heart: 'bezierCurveTo',
    }
    for (const mask of masks.ids) {
      const methods = [
        'save',
        'restore',
        'beginPath',
        'arc',
        'moveTo',
        'lineTo',
        'closePath',
        'roundRect',
        'bezierCurveTo',
        'clip',
        'drawImage',
      ]
      const ctx = Object.fromEntries(methods.map((method) => [method, vi.fn()]))
      drawMedia(ctx as unknown as CanvasRenderingContext2D, { ...clip, mask }, source, 320, 240)
      if (mask !== 'none') expect(ctx[paths[mask]]).toHaveBeenCalled()
      expect(ctx.clip).toHaveBeenCalledTimes(mask === 'none' ? 0 : 1)
      expect(ctx.drawImage).toHaveBeenCalledOnce()
    }
  })
})
