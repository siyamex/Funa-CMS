import { describe, expect, test } from 'bun:test'
import {
  cleanDesign,
  contrastRatio,
  designOf,
  inheritedDesign,
  isDesignValue,
  isHiddenOn,
  resolveDesign,
  withDesignValues,
  withHidden,
  withoutDevice,
} from '../src'

describe('an element’s design', () => {
  test('keeps what’s on the lists, drops the rest one value at a time, and lower-cases colours', () => {
    expect(
      cleanDesign({
        base: { fontSize: 'large', textColor: '#AABBCC', paddingTop: '12px', radius: 'round' },
        tablet: { background: 'accent', borderColor: 'url(x)' },
        phone: 'small',
        hidden: ['phone', 'watch', 'phone'],
        other: true,
      }),
    ).toEqual({
      base: { fontSize: 'large', textColor: '#aabbcc' },
      tablet: { background: 'accent' },
      hidden: ['phone'],
    })
    for (const raw of [undefined, null, 'x', 3, [], {}, { base: {} }, { hidden: [] }]) {
      expect(cleanDesign(raw)).toBeNull()
    }
    expect(designOf({ design: { base: { shadow: 'small' } } })).toEqual({
      base: { shadow: 'small' },
    })
    expect(designOf(undefined)).toBeNull()
  })

  test('accepts the theme’s colours and #rrggbb, and nothing else, for a colour', () => {
    for (const ok of ['accent', 'surface', 'contrast', 'background', '#000000', '#FfFfFf']) {
      expect(isDesignValue('textColor', ok)).toBe(true)
    }
    for (const bad of ['red', '#fff', '#12345g', 'var(--x)', '', 1, null]) {
      expect(isDesignValue('textColor', bad)).toBe(false)
    }
  })

  test('cascades from desktop to tablet to phone', () => {
    const design = {
      base: { fontSize: 'huge', paddingTop: 'large', radius: 'small' },
      tablet: { fontSize: 'xlarge', paddingTop: 'medium' },
      phone: { fontSize: 'large' },
    }
    expect(resolveDesign(design, 'desktop')).toEqual(design.base)
    expect(resolveDesign(design, 'tablet')).toEqual({
      fontSize: 'xlarge',
      paddingTop: 'medium',
      radius: 'small',
    })
    expect(resolveDesign(design, 'phone')).toEqual({
      fontSize: 'large',
      paddingTop: 'medium',
      radius: 'small',
    })
    // What a phone would show without its own: the tablet's.
    expect(inheritedDesign(design, 'phone')).toEqual(resolveDesign(design, 'tablet'))
    expect(inheritedDesign(design, 'tablet')).toEqual(design.base)
    expect(inheritedDesign(design, 'desktop')).toEqual({})
    expect(resolveDesign(null, 'phone')).toEqual({})
  })

  test('changes one device’s styles, refusing values off the lists', () => {
    const start = { base: { fontSize: 'huge' } }
    const phone = withDesignValues(start, 'phone', { fontSize: 'large', radius: 'nope' })
    expect(phone).toEqual({ base: { fontSize: 'huge' }, phone: { fontSize: 'large' } })
    // The original is left as it was, for undo.
    expect(start).toEqual({ base: { fontSize: 'huge' } })
    // Taking a phone's only style away takes its set away, and so on up to nothing at all.
    const back = withDesignValues(phone, 'phone', { fontSize: undefined })
    expect(back).toEqual({ base: { fontSize: 'huge' } })
    expect(withDesignValues(back, 'desktop', { fontSize: undefined })).toBeUndefined()
    expect(withDesignValues(undefined, 'tablet', { background: '#ABCDEF' })).toEqual({
      tablet: { background: '#abcdef' },
    })
    // A name that isn't a style is ignored, not stored.
    expect(
      withDesignValues(undefined, 'desktop', { position: 'fixed' } as unknown as Record<
        string,
        string
      >),
    ).toBeUndefined()
  })

  test('clears a device’s own styles, so it inherits again', () => {
    const design = { base: { fontSize: 'huge' }, tablet: { fontSize: 'large' }, hidden: ['phone'] }
    expect(withoutDevice(design, 'tablet')).toEqual({
      base: { fontSize: 'huge' },
      hidden: ['phone'],
    })
    expect(withoutDevice({ phone: { radius: 'full' } }, 'phone')).toBeUndefined()
  })

  test('hides and shows per device, in device order, without repeats', () => {
    let design = withHidden(undefined, 'phone', true)
    expect(design).toEqual({ hidden: ['phone'] })
    design = withHidden(design, 'desktop', true)
    design = withHidden(design, 'desktop', true)
    expect(design).toEqual({ hidden: ['desktop', 'phone'] })
    expect(isHiddenOn(design, 'desktop')).toBe(true)
    expect(isHiddenOn(design, 'tablet')).toBe(false)
    design = withHidden(design, 'desktop', false)
    expect(withHidden(design, 'phone', false)).toBeUndefined()
  })
})

describe('contrast', () => {
  test('measures as WCAG does, whichever colour comes first', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    expect(contrastRatio('#336699', '#336699')).toBe(1)
  })
})

describe('hover effects', () => {
  test('are kept when on the list, and taken away with undefined', async () => {
    const { cleanDesign, withHover } = await import('../src')
    expect(cleanDesign({ hover: 'glow' })).toEqual({ hover: 'glow' })
    expect(cleanDesign({ hover: 'wobble' })).toBeNull()
    expect(withHover({ hover: 'glow', animation: 'fade' }, undefined)).toEqual({
      animation: 'fade',
    })
    expect(withHover(undefined, 'grow')).toEqual({ hover: 'grow' })
    expect(withHover({ hover: 'grow' }, undefined)).toBeUndefined()
  })
})

describe('widgets', () => {
  test('keep their settings within limits, dropping what doesn’t fit', async () => {
    const { counterOf, iconBoxOf, noticeOf, progressOf, ratingOf } = await import('../src')
    expect(counterOf({ value: -5, prefix: '  £ ', label: 'x'.repeat(500) })).toEqual({
      value: 0,
      prefix: '£',
      suffix: '',
      label: 'x'.repeat(120),
    })
    expect(progressOf({ percent: '73.6' }).percent).toBe(74)
    expect(noticeOf({ tone: 'danger' }).tone).toBe('danger')
    expect(ratingOf({ value: 3.74 }).value).toBe(3.5)
    expect(ratingOf({}).value).toBe(5)
    const box = iconBoxOf({ icon: 'gift', href: 'data:text/html,hi', layout: 'sideways' })
    expect(box).toMatchObject({ icon: 'gift', href: null, layout: 'stacked' })
  })
})

describe('the site’s own fonts', () => {
  test('keep each weight and style once, under names CSS can take', async () => {
    const { themeFontsSchema, themeStyleChoiceOf } = await import('../src')
    const face = { mediaId: '01J00000000000000000000000', weight: 400, style: 'normal' }
    const family = { id: 'brand', name: 'Brand Sans 2', faces: [face] }
    expect(themeFontsSchema.safeParse({ families: [family] }).success).toBe(true)
    expect(
      themeFontsSchema.safeParse({ families: [{ ...family, name: 'نسخ عربي' }] }).success,
    ).toBe(true)
    expect(
      themeFontsSchema.safeParse({ families: [{ ...family, faces: [face, face] }] }).success,
    ).toBe(false)
    expect(themeFontsSchema.safeParse({ families: [{ ...family, name: 'a"b' }] }).success).toBe(
      false,
    )
    expect(
      themeFontsSchema.safeParse({ families: [{ ...family, faces: [{ ...face, weight: 450 }] }] })
        .success,
    ).toBe(false)
    expect(themeStyleChoiceOf({ headingFont: 'brand', direction: 'rtl' })).toEqual({
      headingFont: 'brand',
      direction: 'rtl',
    })
    expect(themeStyleChoiceOf({ direction: 'sideways', bodyFont: 'Not An Id' })).toEqual({})
  })
})
