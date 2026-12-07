import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { enhanceBlocks } from '../src/blocks-client'
import { renderAst } from '../src/render'

/**
 * The website's script for tabs, accordions, sliders and the lightbox, on the renderer's own markup,
 * in a simulated browser. The real-browser check covers layout, scrolling and focus as Chrome does them.
 */

const happy = new Window({ url: 'https://site.example/page' })
// Seen through the standard DOM types, as the script sees a browser.
const window = happy as unknown as globalThis.Window & typeof globalThis
const globals = [
  'document',
  'location',
  'getComputedStyle',
  'requestAnimationFrame',
  'HTMLElement',
  'HTMLDialogElement',
  'HTMLDetailsElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  // A form is read by the window's own FormData, and names are escaped with its CSS.
  'FormData',
  'CSS',
] as const
const saved = globals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)
for (const name of globals) {
  Object.defineProperty(globalThis, name, {
    value: (happy as unknown as Record<string, unknown>)[name],
    configurable: true,
    writable: true,
  })
}
afterAll(async () => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete (globalThis as Record<string, unknown>)[name]
  }
  await happy.happyDOM.close()
})

const { document } = window
const page = (nodes: unknown[]) => {
  document.body.innerHTML = renderAst({ type: 'doc', content: nodes as never })
  enhanceBlocks(document as unknown as Document)
}
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const key = (target: Element, name: string) =>
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }))
/** The nth of a list that's known to have it. */
const nth = <T>(list: readonly T[], index: number): T => {
  const found = list[index]
  if (found === undefined) throw new Error(`Nothing at ${index}`)
  return found
}
const frame = () => new Promise((resolve) => setTimeout(resolve, 50))

beforeEach(() => {
  document.body.innerHTML = ''
  window.location.hash = ''
})

describe('tabs', () => {
  const tabs = {
    type: 'tabs',
    content: [
      { type: 'tab', attrs: { label: 'Prices' }, content: [text('Cheap.')] },
      { type: 'tab', attrs: { label: 'Hours' }, content: [{ ...text('Nine to five.') }] },
      { type: 'tab', attrs: { label: 'Where' }, content: [text('Here.')] },
    ],
  }

  test('become real tabs, the first chosen, each panel named by its tab', () => {
    page([tabs])
    const list = document.querySelector('[role="tablist"]') as unknown as HTMLElement
    const buttons = [...list.querySelectorAll('[role="tab"]')] as unknown as HTMLElement[]
    expect(buttons.map((tab) => tab.textContent)).toEqual(['Prices', 'Hours', 'Where'])
    const panels = [...document.querySelectorAll('.of-tabs__panel')] as unknown as HTMLElement[]
    expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true])
    expect(buttons.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ])
    for (const [index, panel] of panels.entries()) {
      expect(panel.getAttribute('role')).toBe('tabpanel')
      expect(panel.getAttribute('aria-labelledby')).toBe(buttons[index]?.id ?? '')
      expect(buttons[index]?.getAttribute('aria-controls')).toBe(panel.id)
    }
    // Only the chosen tab is in the Tab order; arrows move between them.
    expect(buttons.map((tab) => tab.tabIndex)).toEqual([0, -1, -1])
  })

  test('are chosen by click, by the arrow keys round the ends, and by Home and End', () => {
    page([tabs])
    const buttons = [...document.querySelectorAll('[role="tab"]')] as unknown as HTMLElement[]
    const chosen = () => buttons.findIndex((tab) => tab.getAttribute('aria-selected') === 'true')
    buttons[1]?.click()
    expect(chosen()).toBe(1)
    buttons[1]?.focus()
    key(buttons[1] as HTMLElement, 'ArrowRight')
    expect(chosen()).toBe(2)
    expect(document.activeElement).toBe(buttons[2] as unknown as Element)
    key(buttons[2] as HTMLElement, 'ArrowRight')
    expect(chosen()).toBe(0)
    key(buttons[0] as HTMLElement, 'ArrowLeft')
    expect(chosen()).toBe(2)
    key(buttons[2] as HTMLElement, 'Home')
    expect(chosen()).toBe(0)
    key(buttons[0] as HTMLElement, 'End')
    expect(chosen()).toBe(2)
    expect(
      ([...document.querySelectorAll('.of-tabs__panel')] as unknown as HTMLElement[]).map(
        (panel) => panel.hidden,
      ),
    ).toEqual([true, true, false])
  })

  test('a link to something inside a tab opens that tab, and running twice changes nothing', () => {
    window.location.hash = '#opening-times'
    document.body.innerHTML = renderAst({ type: 'doc', content: [tabs] as never })
    // An anchor the author put inside the second tab.
    document
      .querySelectorAll('.of-tabs__panel')[1]
      ?.insertAdjacentHTML('beforeend', '<span id="opening-times"></span>')
    enhanceBlocks(document as unknown as Document)
    enhanceBlocks(document as unknown as Document)
    expect(document.querySelectorAll('[role="tablist"]')).toHaveLength(1)
    expect(document.querySelectorAll('[role="tab"]')[1]?.getAttribute('aria-selected')).toBe('true')
  })
})

describe('accordions', () => {
  const accordion = (single: boolean) => ({
    type: 'accordion',
    attrs: { single },
    content: ['A', 'B', 'C'].map((label) => ({
      type: 'accordionItem',
      attrs: { label },
      content: [text(`About ${label}.`)],
    })),
  })

  test('with one open at a time, opening one closes the others', () => {
    page([accordion(true)])
    const items = [...document.querySelectorAll('details')] as unknown as HTMLDetailsElement[]
    const names = new Set(items.map((item) => item.getAttribute('name')))
    expect(names.size).toBe(1)
    nth(items, 0).open = true
    nth(items, 0).dispatchEvent(new window.Event('toggle'))
    nth(items, 2).open = true
    nth(items, 2).dispatchEvent(new window.Event('toggle'))
    expect(items.map((item) => item.open)).toEqual([false, false, true])
  })

  test('otherwise items open and close on their own', () => {
    page([accordion(false)])
    const items = [...document.querySelectorAll('details')] as unknown as HTMLDetailsElement[]
    expect(items[0]?.hasAttribute('name')).toBe(false)
    nth(items, 0).open = true
    nth(items, 1).open = true
    nth(items, 1).dispatchEvent(new window.Event('toggle'))
    expect(items.map((item) => item.open)).toEqual([true, true, false])
  })
})

describe('sliders', () => {
  const image = (n: number) => ({ type: 'image', attrs: { src: `/s${n}.jpg`, alt: `Slide ${n}` } })

  test('get buttons and say which slide shows, moving a full width at a time', async () => {
    page([{ type: 'slider', content: [image(1), image(2), image(3)] }])
    const track = document.querySelector('.of-slider__track') as unknown as HTMLElement
    Object.defineProperty(track, 'clientWidth', { value: 600, configurable: true })
    const asked: number[] = []
    track.scrollTo = ((options: ScrollToOptions) => {
      asked.push(options.left ?? -1)
      track.scrollLeft = options.left ?? 0
      track.dispatchEvent(new window.Event('scroll'))
    }) as never
    const status = document.querySelector('.of-slider__status') as unknown as HTMLElement
    const previous = document.querySelector('[aria-label="Previous slide"]') as HTMLButtonElement
    const next = document.querySelector('[aria-label="Next slide"]') as HTMLButtonElement
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toBe('1 of 3')
    expect(previous.disabled).toBe(true)

    next.click()
    await frame()
    expect(asked).toEqual([600])
    expect(status.textContent).toBe('2 of 3')
    expect(previous.disabled).toBe(false)

    key(track, 'ArrowRight')
    await frame()
    expect(status.textContent).toBe('3 of 3')
    expect(next.disabled).toBe(true)
    key(track, 'ArrowLeft')
    await frame()
    expect(asked).toEqual([600, 1200, 600])
  })

  test('with one slide, there is nothing to add', () => {
    page([{ type: 'slider', content: [image(1)] }])
    expect(document.querySelector('.of-slider__controls')).toBeNull()
  })
})

describe('the lightbox', () => {
  const gallery = {
    type: 'gallery',
    attrs: { lightbox: true },
    content: [
      { type: 'image', attrs: { src: '/one.jpg', alt: 'The first' } },
      { type: 'image', attrs: { src: '/two.jpg', alt: '' } },
    ],
  }

  test('shows an image over the page, steps through the rest, and closes back to the link', () => {
    page([gallery])
    const links = [...document.querySelectorAll('a.of-gallery__open')] as unknown as HTMLElement[]
    links[0]?.focus()
    links[0]?.click()
    const dialog = document.querySelector('dialog.of-lightbox') as unknown as HTMLDialogElement
    expect(dialog.open).toBe(true)
    const image = dialog.querySelector('img') as unknown as HTMLImageElement
    expect(image.getAttribute('src')).toBe('https://site.example/one.jpg')
    expect(image.alt).toBe('The first')
    expect(dialog.querySelector('.of-lightbox__caption')?.textContent).toBe('The first')
    expect(dialog.querySelector('.of-lightbox__count')?.textContent).toBe('1 of 2')

    key(dialog as unknown as HTMLElement, 'ArrowRight')
    expect(image.getAttribute('src')).toBe('https://site.example/two.jpg')
    // No words for it, so no caption.
    expect((dialog.querySelector('.of-lightbox__caption') as unknown as HTMLElement).hidden).toBe(
      true,
    )
    ;(dialog.querySelector('[aria-label="Next image"]') as unknown as HTMLElement).click()
    expect(image.getAttribute('src')).toBe('https://site.example/one.jpg')

    ;(dialog.querySelector('[aria-label="Close"]') as unknown as HTMLElement).click()
    expect(dialog.open).toBe(false)
    expect(document.activeElement).toBe(links[0] as unknown as Element)
  })

  test('opening in a new tab stays the browser’s', () => {
    page([gallery])
    const link = document.querySelector('a.of-gallery__open') as unknown as HTMLElement
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    link.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    expect(document.querySelector('dialog.of-lightbox[open]')).toBeNull()
  })
})

describe('forms', () => {
  const contact = {
    type: 'form',
    attrs: { formId: 'abcdefghij012345', name: 'Contact' },
    content: [
      { type: 'formField', attrs: { name: 'who', kind: 'text', label: 'Name', required: true } },
      { type: 'formField', attrs: { name: 'mail', kind: 'email', label: 'Email' } },
    ],
  }
  const realFetch = globalThis.fetch
  const answer = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    return calls
  }
  const send = async () => {
    const form = document.querySelector('form') as unknown as HTMLFormElement
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    await frame()
    return form
  }

  test('sent in place: the form gives way to its note', async () => {
    const calls = answer(201, { id: 'x', message: 'Thanks' })
    try {
      page([contact])
      const form = await send()
      expect(calls[0]?.init.method).toBe('POST')
      expect(new Headers(calls[0]?.init.headers).get('accept')).toBe('application/json')
      expect(form.classList.contains('of-form--sent')).toBe(true)
      expect(document.activeElement?.classList.contains('of-form__sent')).toBe(true)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test('each answer that needs another look says why, and the first gets the focus', async () => {
    answer(422, {
      error: {
        code: 'invalid_submission',
        message: 'Some answers need another look.',
        details: { errors: { who: 'This one is needed.', mail: 'Write an email address.' } },
      },
    })
    try {
      page([contact])
      const form = await send()
      const note = form.querySelector(
        '#of-form-abcdefghij012345-who-error',
      ) as unknown as HTMLElement
      expect(note.hidden).toBe(false)
      expect(note.textContent).toBe('This one is needed.')
      expect(form.querySelector('[name="mail"]')?.getAttribute('aria-invalid')).toBe('true')
      expect((form.querySelector('.of-form__summary') as unknown as HTMLElement).textContent).toBe(
        '2 answers need another look.',
      )
      expect(document.activeElement?.getAttribute('name')).toBe('who')
      expect(form.classList.contains('of-form--sent')).toBe(false)

      // Sent again and fine: the old messages go.
      answer(201, { id: 'y' })
      await send()
      expect(note.hidden).toBe(true)
      expect(form.querySelector('[aria-invalid]')).toBeNull()
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test('too many sent, or no connection, says so plainly', async () => {
    answer(429, { error: { code: 'rate_limited', message: 'Too many requests.' } })
    try {
      page([contact])
      const form = await send()
      expect(
        (form.querySelector('.of-form__summary') as unknown as HTMLElement).textContent,
      ).toContain('Try again in a few minutes')
      globalThis.fetch = (async () => {
        throw new TypeError('offline')
      }) as unknown as typeof fetch
      await send()
      expect(
        (form.querySelector('.of-form__summary') as unknown as HTMLElement).textContent,
      ).toContain('Check your connection')
      expect((form.querySelector('button') as unknown as HTMLButtonElement).disabled).toBe(false)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('entrance animations', () => {
  /** An observer the test drives, standing in for the browser's. */
  class FakeObserver {
    static all: FakeObserver[] = []
    readonly watched = new Set<Element>()
    constructor(
      readonly callback: (entries: { target: Element; isIntersecting: boolean }[]) => void,
    ) {
      FakeObserver.all.push(this)
    }
    observe(element: Element) {
      this.watched.add(element)
    }
    unobserve(element: Element) {
      this.watched.delete(element)
    }
    disconnect() {
      this.watched.clear()
    }
    /** The browser saying an element came into view. */
    show(element: Element) {
      this.callback([{ target: element, isIntersecting: true }])
    }
  }
  const root = () => document.documentElement as unknown as HTMLElement
  const animated = (animation: string) => ({
    type: 'paragraph',
    attrs: { design: { animation } },
    content: [{ type: 'text', text: animation }],
  })
  const at = (selector: string, top: number) => {
    const element = document.querySelector(selector) as unknown as HTMLElement
    element.getBoundingClientRect = () =>
      ({ top, bottom: top + 40, width: 300, height: 40, left: 0, right: 300 }) as DOMRect
    return element
  }
  const motion = (reduce: boolean) =>
    Object.defineProperty(globalThis, 'matchMedia', {
      value: (query: string) => ({ matches: reduce && query.includes('reduce') }),
      configurable: true,
      writable: true,
    })

  beforeEach(() => {
    FakeObserver.all = []
    root().classList.remove('of-anim-ready')
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: FakeObserver,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'innerHeight', {
      value: 800,
      configurable: true,
      writable: true,
    })
    motion(false)
  })
  afterAll(() => {
    for (const name of ['IntersectionObserver', 'innerHeight', 'matchMedia']) {
      delete (globalThis as Record<string, unknown>)[name]
    }
  })

  const render = () => {
    document.body.innerHTML = renderAst({
      type: 'doc',
      content: [animated('fade'), animated('rise'), animated('zoom')] as never,
    })
  }

  test('what’s on screen shows at once; the rest come in as they’re reached, once', () => {
    render()
    const seen = at('.of-anim--fade', 100)
    const above = at('.of-anim--rise', -400)
    const below = at('.of-anim--zoom', 2000)
    enhanceBlocks(document as unknown as Document)

    expect(root().classList.contains('of-anim-ready')).toBe(true)
    expect(seen.classList.contains('is-in')).toBe(true)
    // Scrolled past already, as when coming back to a page: shown, not hidden above.
    expect(above.classList.contains('is-in')).toBe(true)
    expect(below.classList.contains('is-in')).toBe(false)
    const observer = nth(FakeObserver.all, 0)
    expect([...observer.watched]).toEqual([below])

    observer.show(below)
    expect(below.classList.contains('is-in')).toBe(true)
    expect(observer.watched.size).toBe(0)

    // Run again, nothing is watched twice.
    enhanceBlocks(document as unknown as Document)
    expect(FakeObserver.all).toHaveLength(1)
  })

  test('one not drawn yet, in a closed tab or hidden on this device, waits until it is', () => {
    render()
    const hidden = document.querySelector('.of-anim--fade') as unknown as HTMLElement
    hidden.getBoundingClientRect = () =>
      ({ top: 0, bottom: 0, width: 0, height: 0, left: 0, right: 0 }) as DOMRect
    enhanceBlocks(document as unknown as Document)
    expect(hidden.classList.contains('is-in')).toBe(false)
    expect(nth(FakeObserver.all, 0).watched.has(hidden)).toBe(true)
  })

  test('readers who ask for less motion get none, and nothing is hidden', () => {
    motion(true)
    render()
    enhanceBlocks(document as unknown as Document)
    expect(root().classList.contains('of-anim-ready')).toBe(false)
    expect(FakeObserver.all).toHaveLength(0)
  })

  test('a browser without IntersectionObserver shows everything as it is', () => {
    delete (globalThis as Record<string, unknown>)['IntersectionObserver']
    render()
    enhanceBlocks(document as unknown as Document)
    expect(root().classList.contains('of-anim-ready')).toBe(false)
  })
  test('counters are grouped for the page’s language, and count up as they’re reached', () => {
    root().setAttribute('lang', 'en')
    document.body.innerHTML = renderAst({
      type: 'doc',
      content: [
        { type: 'counter', attrs: { value: 12500, suffix: '+' } },
        { type: 'progressBar', attrs: { label: 'Design', percent: 70 } },
      ] as never,
    })
    const frames: FrameRequestCallback[] = []
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      value: (callback: FrameRequestCallback) => frames.push(callback),
      configurable: true,
      writable: true,
    })
    enhanceBlocks(document as unknown as Document)
    const value = document.querySelector('.of-counter__value') as unknown as HTMLElement
    const bar = document.querySelector('.of-progress') as unknown as HTMLElement
    expect(value.textContent).toBe('12,500')
    expect(root().classList.contains('of-meters-ready')).toBe(true)

    const observer = FakeObserver.all.at(-1) as FakeObserver
    observer.show(value)
    expect(value.textContent).toBe('0')
    // Past the end of the count, it settles on the number.
    for (const frame of frames.splice(0)) frame(performance.now() + 5000)
    expect(value.textContent).toBe('12,500')
    observer.show(bar)
    expect(bar.classList.contains('is-in')).toBe(true)
    delete (globalThis as Record<string, unknown>)['requestAnimationFrame']
  })

  test('with less motion asked for, counters show their number and don’t move', () => {
    motion(true)
    document.body.innerHTML = renderAst({
      type: 'doc',
      content: [{ type: 'counter', attrs: { value: 980 } }] as never,
    })
    const before = FakeObserver.all.length
    enhanceBlocks(document as unknown as Document)
    expect(
      (document.querySelector('.of-counter__value') as unknown as HTMLElement).textContent,
    ).toBe('980')
    expect(FakeObserver.all.length).toBe(before)
  })
})

describe('a countdown on the page', () => {
  const draw = (until: string) => {
    document.body.innerHTML = renderAst({
      type: 'doc',
      content: [{ type: 'countdown', attrs: { until, done: 'Over now' } }],
    })
    enhanceBlocks(document)
    return document.body
  }

  test('its date becomes days, hours, minutes and seconds', () => {
    const body = draw(new Date(Date.now() + 2 * 86_400_000 + 60_000).toISOString())
    expect(body.querySelectorAll('.of-countdown__unit')).toHaveLength(4)
    expect(body.querySelector('.of-countdown__value')?.textContent).toBe('2')
    expect(body.querySelector('.of-countdown__date')).toBeNull()
  })

  test('once the moment has passed it says so', () => {
    const body = draw('2001-01-01T00:00:00Z')
    expect(body.querySelector<HTMLElement>('.of-countdown__units')?.hidden).toBe(true)
    expect(body.querySelector<HTMLElement>('.of-countdown__done')?.hidden).toBe(false)
  })
})
