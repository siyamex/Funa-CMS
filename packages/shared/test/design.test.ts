import { describe, expect, test } from 'bun:test'
import {
  cleanDesign,
  contrastRatio,
  designOf,
  inheritedDesign,
  isDesignValue,
  isHiddenOn,
  parseGradient,
  resolveDesign,
  withDesignValues,
  withHidden,
  withHoverValues,
  withoutDevice,
} from '../src'

describe('an element’s design', () => {
  test('keeps what’s on the lists, drops the rest one value at a time, and lower-cases colours', () => {
    expect(
      cleanDesign({
        base: { fontSize: 'large', textColor: '#AABBCC', paddingTop: '12px', radius: 'round' },
        whenHovered: { background: '#FFEEDD', fontSize: 'large' },
        tablet: { background: 'accent', borderColor: 'url(x)' },
        phone: 'small',
        hidden: ['phone', 'watch', 'phone'],
        other: true,
      }),
    ).toEqual({
      base: { fontSize: 'large', textColor: '#aabbcc', paddingTop: '12px' },
      tablet: { background: 'accent' },
      whenHovered: { background: '#ffeedd' },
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

describe('styles of one’s own, past the theme’s named steps', () => {
  test('lengths: digits and a unit, for the styles that take them, and nothing else', () => {
    for (const ok of ['0', '24px', '1.5rem', '62.5%', '100vh', '9999px']) {
      expect(isDesignValue('paddingTop', ok)).toBe(true)
      expect(isDesignValue('width', ok)).toBe(true)
    }
    for (const bad of [
      '24',
      '-8px',
      '1.55rem',
      '12345px',
      '10 px',
      '1e3px',
      'calc(1px+2px)',
      'var(--x)',
      'url(x)',
      '1px;color:red',
      '10pt',
      '',
    ]) {
      expect(isDesignValue('paddingTop', bad)).toBe(false)
      expect(isDesignValue('width', bad)).toBe(false)
    }
    // A named step still works where lengths do, but a length isn't a font or a colour.
    expect(isDesignValue('fontSize', 'large')).toBe(true)
    expect(isDesignValue('fontSize', '18px')).toBe(true)
    expect(isDesignValue('fontWeight', '700px')).toBe(false)
    expect(isDesignValue('textColor', '12px')).toBe(false)
    // Width has no named steps.
    expect(isDesignValue('width', 'large')).toBe(false)
  })

  test('opacity is a whole number from 0 to 100', () => {
    for (const ok of ['0', '5', '50', '100']) expect(isDesignValue('opacity', ok)).toBe(true)
    for (const bad of ['101', '-1', '0.5', '50%', 'half', '050']) {
      expect(isDesignValue('opacity', bad)).toBe(false)
    }
  })

  test('a gradient is an angle and two #rrggbb colours, kept in lower case', () => {
    expect(isDesignValue('gradient', '135,#AABBCC,#112233')).toBe(true)
    expect(parseGradient('360,#000000,#ffffff')).toEqual({
      angle: 360,
      from: '#000000',
      to: '#ffffff',
    })
    expect(parseGradient('0,#000000,#ffffff')?.angle).toBe(0)
    for (const bad of [
      '361,#000000,#ffffff',
      '90,#000,#fff',
      '90,red,blue',
      '90,#000000',
      '90,#000000,#ffffff,#123456',
      'linear-gradient(red,blue)',
      '90deg,#000000,#ffffff',
      '90,#000000,url(x)',
    ]) {
      expect(isDesignValue('gradient', bad)).toBe(false)
    }
    expect(cleanDesign({ base: { gradient: '90,#AABBCC,#112233' } })).toEqual({
      base: { gradient: '90,#aabbcc,#112233' },
    })
  })

  test('each corner takes a step or a length', () => {
    const corners = [
      'cornerTopStart',
      'cornerTopEnd',
      'cornerBottomStart',
      'cornerBottomEnd',
    ] as const
    for (const corner of corners) {
      expect(isDesignValue(corner, 'full')).toBe(true)
      expect(isDesignValue(corner, '12px')).toBe(true)
      expect(isDesignValue(corner, 'huge')).toBe(false)
    }
  })

  test('hover styles are colours, opacity and shadow only, and are set apart from the rest', () => {
    const design = withHoverValues(undefined, {
      background: '#FF0000',
      opacity: '80',
      paddingTop: '40px',
      width: '10px',
      shadow: 'large',
    })
    expect(design).toEqual({
      whenHovered: { background: '#ff0000', opacity: '80', shadow: 'large' },
    })
    expect(
      withHoverValues(design, { background: undefined, opacity: undefined, shadow: undefined }),
    ).toBe(undefined)
    // Written straight into stored content, the same limits hold.
    expect(
      cleanDesign({ whenHovered: { textColor: 'accent', paddingTop: '9px', fontSize: 'large' } }),
    ).toEqual({ whenHovered: { textColor: 'accent' } })
    expect(withHoverValues({ base: { shadow: 'small' } }, { opacity: '50' })).toEqual({
      base: { shadow: 'small' },
      whenHovered: { opacity: '50' },
    })
  })

  test('a device’s own lengths override the desktop’s, as the named steps do', () => {
    const design = withDesignValues(
      withDesignValues(undefined, 'desktop', { paddingTop: '64px', width: '50%' }),
      'phone',
      { paddingTop: '16px' },
    )
    expect(resolveDesign(design, 'desktop')).toEqual({ paddingTop: '64px', width: '50%' })
    expect(resolveDesign(design, 'phone')).toEqual({ paddingTop: '16px', width: '50%' })
  })
})
