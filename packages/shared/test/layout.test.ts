import { describe, expect, test } from 'bun:test'
import { embedFromUrl, embedPlayerUrl, readsBestOn, themeStyleChoiceOf } from '../src'

describe('video addresses', () => {
  test('every form people paste names the same video', () => {
    for (const address of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?si=abc',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      ' https://www.youtube.com/watch?v=dQw4w9WgXcQ ',
    ]) {
      expect({ address, found: embedFromUrl(address) }).toEqual({
        address,
        found: { provider: 'youtube', id: 'dQw4w9WgXcQ' },
      })
    }
    for (const address of [
      'https://vimeo.com/76979871',
      'https://vimeo.com/channels/staffpicks/76979871',
      'https://player.vimeo.com/video/76979871',
    ]) {
      expect(embedFromUrl(address)).toEqual({ provider: 'vimeo', id: '76979871' })
    }
  })

  test('anything else isn’t a video', () => {
    for (const address of [
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/channel/UC123',
      'https://youtu.be.evil.example/dQw4w9WgXcQ',
      'https://evil.example/watch?v=dQw4w9WgXcQ',
      'javascript:alert(1)',
      'not a url',
      'https://vimeo.com/about',
    ]) {
      expect(embedFromUrl(address)).toBeNull()
    }
  })

  test('players come only from the providers’ own addresses', () => {
    expect(embedPlayerUrl({ provider: 'youtube', id: 'dQw4w9WgXcQ' })).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    )
    expect(embedPlayerUrl({ provider: 'vimeo', id: '1' })).toBe(
      'https://player.vimeo.com/video/1?dnt=1',
    )
    expect(embedPlayerUrl({ provider: 'youtube', id: '../../../evil' })).toBeNull()
  })
})

describe('readable text on a colour', () => {
  test('light on dark colours, dark on light ones', () => {
    expect(readsBestOn('#000000')).toBe('light')
    expect(readsBestOn('#1f5fbf')).toBe('light')
    expect(readsBestOn('#ffffff')).toBe('dark')
    expect(readsBestOn('#ffee00')).toBe('dark')
    // Mid-grey reads better with black, by WCAG's measure.
    expect(readsBestOn('#808080')).toBe('dark')
  })
})

describe('a stored theme style choice', () => {
  test('keeps what fits and leaves out what doesn’t, rather than refusing it all', () => {
    expect(themeStyleChoiceOf({ palette: 'sunrise', font: 'modern', accent: '#AA3300' })).toEqual({
      palette: 'sunrise',
      font: 'modern',
      accent: '#AA3300',
    })
    expect(
      themeStyleChoiceOf({
        palette: 'Not An Id',
        font: 42,
        accent: 'red',
        other: 'kept for the theme',
      }),
    ).toEqual({})
    // One bad value takes only itself out.
    expect(themeStyleChoiceOf({ palette: 'Bad Id', font: 'modern', accent: '#123456' })).toEqual({
      font: 'modern',
      accent: '#123456',
    })
    expect(themeStyleChoiceOf({ palette: 'sunrise', font: 'Bad Id', accent: '#123456' })).toEqual({
      palette: 'sunrise',
      accent: '#123456',
    })
    expect(themeStyleChoiceOf({ palette: 'sunrise', font: 'modern', accent: 'blue' })).toEqual({
      palette: 'sunrise',
      font: 'modern',
    })
    expect(themeStyleChoiceOf(null)).toEqual({})
    expect(themeStyleChoiceOf('nonsense')).toEqual({})
  })
})
