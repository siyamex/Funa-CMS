/**
 * The layout blocks' behaviour on the website, for themes to load once per page with
 * `enhanceBlocks(document)`; the theme kit's `BlockScripts` does. Every block reads and works without
 * it: tabs as headed sections, accordions as `<details>`, a slider as a row that scrolls, and a
 * gallery's images as links to themselves. This only makes them nicer: real tabs, one accordion item
 * open at a time, buttons for the slider, and images shown over the page.
 *
 * It follows the WAI-ARIA patterns for tabs and carousels, never moves on by itself, and keeps to
 * instant scrolling for readers who ask for reduced motion.
 */

let counter = 0
/** An id no element on the page has yet. */
function freshId(prefix: string): string {
  let id: string
  do {
    counter += 1
    id = `${prefix}-${counter}`
  } while (document.getElementById(id))
  return id
}

/** Marks a block as done, so running this twice, or on new content, never doubles anything up. */
function claim(element: HTMLElement): boolean {
  if (element.hasAttribute('data-of-ready')) return false
  element.setAttribute('data-of-ready', '')
  return true
}

const isRtl = (element: Element) => getComputedStyle(element).direction === 'rtl'

const prefersLessMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const scrollBehaviour = (): ScrollBehavior => (prefersLessMotion() ? 'auto' : 'smooth')

/** Arrows go the way they point, which is backwards through the items on a right-to-left page. */
function stepFor(key: string, rtl: boolean): -1 | 1 | null {
  if (key === 'ArrowRight') return rtl ? -1 : 1
  if (key === 'ArrowLeft') return rtl ? 1 : -1
  return null
}

const CHEVRON_START =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 6l-6 6 6 6"/></svg>'
const CHEVRON_END =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6"/></svg>'

function button(className: string, label: string, html: string): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = className
  element.setAttribute('aria-label', label)
  element.innerHTML = html
  return element
}

// ---------------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------------

export function enhanceTabs(root: HTMLElement): void {
  if (!claim(root)) return
  const panels = [...root.children].filter((child): child is HTMLElement =>
    child.classList.contains('of-tabs__panel'),
  )
  if (panels.length === 0) return
  const list = document.createElement('div')
  list.className = 'of-tabs__list'
  list.setAttribute('role', 'tablist')
  const tabs = panels.map((panel, index) => {
    const label = panel.querySelector(':scope > .of-tabs__label')
    const tab = document.createElement('button')
    tab.type = 'button'
    tab.className = 'of-tabs__tab'
    tab.setAttribute('role', 'tab')
    tab.id = freshId('of-tab')
    if (!panel.id) panel.id = freshId('of-tab-panel')
    tab.textContent = label?.textContent?.trim() || `Tab ${index + 1}`
    tab.setAttribute('aria-controls', panel.id)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    panel.tabIndex = 0
    list.append(tab)
    return tab
  })
  root.prepend(list)
  root.classList.add('of-tabs--ready')

  const select = (index: number, focus: boolean) => {
    tabs.forEach((tab, at) => {
      const chosen = at === index
      tab.setAttribute('aria-selected', String(chosen))
      tab.tabIndex = chosen ? 0 : -1
      ;(panels[at] as HTMLElement).hidden = !chosen
    })
    if (focus) tabs[index]?.focus()
  }

  // A link to something inside a tab opens that tab.
  let start = 0
  const target = location.hash
    ? document.getElementById(decodeURIComponent(location.hash.slice(1)))
    : null
  if (target) {
    const holding = panels.findIndex((panel) => panel.contains(target))
    if (holding >= 0) start = holding
  }
  select(start, false)

  list.addEventListener('click', (event) => {
    const index = tabs.indexOf(
      (event.target as Element).closest('[role="tab"]') as HTMLButtonElement,
    )
    if (index >= 0) select(index, false)
  })
  list.addEventListener('keydown', (event) => {
    const current = tabs.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    let next: number | null = null
    const step = stepFor(event.key, isRtl(root))
    if (step !== null) next = (current + step + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next === null) return
    event.preventDefault()
    select(next, true)
  })
}

// ---------------------------------------------------------------------------------------------------
// Accordions with one item open at a time
// ---------------------------------------------------------------------------------------------------

export function enhanceAccordion(root: HTMLElement): void {
  if (!claim(root)) return
  const items = [...root.children].filter(
    (child): child is HTMLDetailsElement => child.tagName === 'DETAILS',
  )
  // Browsers that know grouped `<details>` close the others themselves; this does it for the rest.
  const group = freshId('of-accordion')
  for (const item of items) item.setAttribute('name', group)
  root.addEventListener(
    'toggle',
    (event) => {
      const opened = event.target
      if (!(opened instanceof HTMLElement) || opened.tagName !== 'DETAILS') return
      if (!(opened as HTMLDetailsElement).open) return
      for (const item of items) if (item !== opened && item.open) item.open = false
    },
    // `toggle` doesn't bubble.
    true,
  )
}

// ---------------------------------------------------------------------------------------------------
// Sliders
// ---------------------------------------------------------------------------------------------------

export function enhanceSlider(root: HTMLElement): void {
  if (!claim(root)) return
  const track = root.querySelector<HTMLElement>(':scope > .of-slider__track')
  if (!track) return
  const slides = [...track.children] as HTMLElement[]
  if (slides.length < 2) return

  const previous = button('of-slider__button of-slider__previous', 'Previous slide', CHEVRON_START)
  const next = button('of-slider__button of-slider__next', 'Next slide', CHEVRON_END)
  const status = document.createElement('p')
  status.className = 'of-slider__status'
  status.setAttribute('aria-live', 'polite')
  const controls = document.createElement('div')
  controls.className = 'of-slider__controls'
  controls.append(previous, status, next)
  root.append(controls)
  root.classList.add('of-slider--ready')

  const current = () => {
    const width = track.clientWidth || 1
    // Scrolling runs negative on right-to-left pages.
    return Math.min(slides.length - 1, Math.max(0, Math.round(Math.abs(track.scrollLeft) / width)))
  }
  let shown = -1
  const update = () => {
    const index = current()
    if (index === shown) return
    shown = index
    status.textContent = `${index + 1} of ${slides.length}`
    previous.disabled = index === 0
    next.disabled = index === slides.length - 1
  }
  // Each slide is the track's full width, so slide n starts n widths along, leftwards when right to left.
  const go = (index: number) => {
    const at = Math.min(slides.length - 1, Math.max(0, index))
    const left = at * track.clientWidth * (isRtl(track) ? -1 : 1)
    track.scrollTo({ left, behavior: scrollBehaviour() })
  }
  previous.addEventListener('click', () => go(current() - 1))
  next.addEventListener('click', () => go(current() + 1))
  track.addEventListener('keydown', (event) => {
    const step = stepFor(event.key, isRtl(track))
    if (step === null) return
    event.preventDefault()
    go(current() + step)
  })
  let pending = false
  track.addEventListener(
    'scroll',
    () => {
      if (pending) return
      pending = true
      requestAnimationFrame(() => {
        pending = false
        update()
      })
    },
    { passive: true },
  )
  update()
}

// ---------------------------------------------------------------------------------------------------
// A gallery's lightbox
// ---------------------------------------------------------------------------------------------------

interface Viewer {
  dialog: HTMLDialogElement
  show: (links: HTMLAnchorElement[], index: number) => void
}

let viewer: Viewer | null = null

/** One viewer for the whole page, made the first time it's needed. */
function lightbox(): Viewer {
  if (viewer?.dialog.isConnected) return viewer
  const dialog = document.createElement('dialog')
  dialog.className = 'of-lightbox'
  dialog.setAttribute('aria-label', 'Image viewer')
  const figure = document.createElement('figure')
  figure.className = 'of-lightbox__figure'
  const image = document.createElement('img')
  image.className = 'of-lightbox__image'
  const caption = document.createElement('figcaption')
  caption.className = 'of-lightbox__caption'
  figure.append(image, caption)
  const count = document.createElement('p')
  count.className = 'of-lightbox__count'
  count.setAttribute('aria-live', 'polite')
  const close = button(
    'of-lightbox__close',
    'Close',
    '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  )
  const previous = button(
    'of-lightbox__step of-lightbox__previous',
    'Previous image',
    CHEVRON_START,
  )
  const next = button('of-lightbox__step of-lightbox__next', 'Next image', CHEVRON_END)
  dialog.append(figure, count, previous, next, close)
  document.body.append(dialog)

  let links: HTMLAnchorElement[] = []
  let index = 0
  let opener: HTMLElement | null = null
  const render = () => {
    const link = links[index]
    if (!link) return
    const alt = link.querySelector('img')?.getAttribute('alt') ?? ''
    image.src = link.href
    image.alt = alt
    caption.textContent = alt
    caption.hidden = alt === ''
    count.textContent = `${index + 1} of ${links.length}`
    previous.hidden = links.length < 2
    next.hidden = links.length < 2
  }
  const step = (by: number) => {
    index = (index + by + links.length) % links.length
    render()
  }
  previous.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  close.addEventListener('click', () => dialog.close())
  // A click on the dim backdrop, outside the picture and its buttons, closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('keydown', (event) => {
    const by = stepFor(event.key, isRtl(document.documentElement))
    if (by === null || links.length < 2) return
    event.preventDefault()
    step(by)
  })
  dialog.addEventListener('close', () => {
    image.removeAttribute('src')
    opener?.focus()
  })

  viewer = {
    dialog,
    show(list, at) {
      links = list
      index = at
      opener = list[at] ?? null
      render()
      dialog.showModal()
      close.focus()
    },
  }
  return viewer
}

export function enhanceLightbox(gallery: HTMLElement): void {
  if (!claim(gallery)) return
  gallery.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    // Opening in a new tab or window stays the browser's.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = (event.target as Element).closest<HTMLAnchorElement>('a.of-gallery__open')
    if (!link || !gallery.contains(link)) return
    const links = [...gallery.querySelectorAll<HTMLAnchorElement>('a.of-gallery__open')]
    if (typeof HTMLDialogElement === 'undefined') return
    event.preventDefault()
    lightbox().show(links, links.indexOf(link))
  })
}

// ---------------------------------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------------------------------

const GENERIC_PROBLEM = 'It couldn’t be sent just now. Check your connection, then try again.'

/**
 * Sends a form without leaving the page: on success its note takes its place; otherwise each answer
 * that needs another look says why, and the first gets the focus.
 */
export function enhanceForm(form: HTMLFormElement): void {
  if (!claim(form)) return
  if (typeof fetch !== 'function' || typeof FormData !== 'function') return
  const summary = form.querySelector<HTMLElement>('.of-form__summary')
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  const sent = form.querySelector<HTMLElement>('.of-form__sent')

  const clear = () => {
    for (const message of form.querySelectorAll<HTMLElement>('.of-form__field-error')) {
      message.textContent = ''
      message.hidden = true
    }
    for (const control of form.querySelectorAll('[aria-invalid]'))
      control.removeAttribute('aria-invalid')
    if (summary) {
      summary.textContent = ''
      summary.hidden = true
    }
  }
  const say = (text: string) => {
    if (!summary) return
    summary.textContent = text
    summary.hidden = false
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clear()
    if (button) button.disabled = true
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: new FormData(form),
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      if (response.ok) {
        form.reset()
        form.classList.add('of-form--sent')
        sent?.focus()
        return
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: { errors?: Record<string, string> } }
      } | null
      const errors = body?.error?.details?.errors
      if (response.status === 422 && errors) {
        let first: HTMLElement | null = null
        for (const [name, message] of Object.entries(errors)) {
          const controls = [...form.querySelectorAll<HTMLElement>(`[name="${CSS.escape(name)}"]`)]
          const note = controls[0]
            ?.closest('.of-form__field')
            ?.querySelector<HTMLElement>('.of-form__field-error')
          if (note) {
            note.textContent = message
            note.hidden = false
          }
          for (const control of controls) control.setAttribute('aria-invalid', 'true')
          first ??= controls[0] ?? null
        }
        const count = Object.keys(errors).length
        say(
          errors['_form'] ??
            (count === 1
              ? 'One answer needs another look.'
              : `${count} answers need another look.`),
        )
        first?.focus()
        return
      }
      say(
        response.status === 429
          ? 'A lot has been sent from here just now. Try again in a few minutes.'
          : (body?.error?.message ?? GENERIC_PROBLEM),
      )
    } catch {
      say(GENERIC_PROBLEM)
    } finally {
      if (button) button.disabled = false
    }
  })
}

/** Every block on the page, or under `root`, that has behaviour to add. Safe to call again. */
/**
 * Elements that come into view as the reader scrolls to them. The page's stylesheet hides them only
 * once this has marked the page ready, so without the script everything is simply there. What's on
 * screen already, or scrolled past, is shown at once, so nothing blinks out and back; the rest come in
 * as they come near, once each. Readers who ask for less motion get none of this.
 */
function enhanceAnimations(root: ParentNode): void {
  if (prefersLessMotion() || typeof IntersectionObserver !== 'function') return
  const elements = [...root.querySelectorAll<HTMLElement>('.of-anim')].filter((element) => {
    // Its own mark, as the block it's on may be claimed for tabs or a slider too.
    if (element.hasAttribute('data-of-anim-seen')) return false
    element.setAttribute('data-of-anim-seen', '')
    return true
  })
  if (elements.length === 0) return
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.add('is-in')
        observer.unobserve(entry.target)
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  )
  const viewport =
    (typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 0) ||
    document.documentElement.clientHeight
  for (const element of elements) {
    const box = element.getBoundingClientRect()
    const drawn = box.width > 0 || box.height > 0
    // In view now, or above it. One not drawn, in a closed tab or hidden on this device, waits.
    if (drawn && box.top < viewport) element.classList.add('is-in')
    else observer.observe(element)
  }
  document.documentElement.classList.add('of-anim-ready')
}

/**
 * Counters and progress bars. A counter's number is grouped for the page's language straight away;
 * then, unless the reader asks for less motion, it counts up from nothing as it comes into view, and a
 * progress bar fills. Without the script, or the observer, both are simply shown as they are.
 */
function enhanceMeters(root: ParentNode): void {
  const lang = document.documentElement.lang || undefined
  let format: Intl.NumberFormat
  try {
    format = new Intl.NumberFormat(lang)
  } catch {
    format = new Intl.NumberFormat()
  }
  const counters = [...root.querySelectorAll<HTMLElement>('[data-of-count]')].filter(
    (element) => !element.hasAttribute('data-of-count-seen'),
  )
  const bars = [...root.querySelectorAll<HTMLElement>('.of-progress')].filter(
    (element) => !element.hasAttribute('data-of-meter-seen'),
  )
  for (const element of counters) {
    element.setAttribute('data-of-count-seen', '')
    const target = Number(element.dataset['ofCount'])
    if (Number.isFinite(target)) element.textContent = format.format(target)
  }
  for (const element of bars) element.setAttribute('data-of-meter-seen', '')
  if (counters.length === 0 && bars.length === 0) return
  if (prefersLessMotion() || typeof IntersectionObserver !== 'function') return
  if (typeof requestAnimationFrame !== 'function') return

  const count = (element: HTMLElement) => {
    const target = Number(element.dataset['ofCount'])
    if (!Number.isFinite(target) || target <= 0) return
    const start = performance.now()
    const duration = 1400
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      // Quick at first, settling gently on the number.
      const eased = 1 - (1 - progress) ** 3
      element.textContent = format.format(Math.round(target * eased))
      if (progress < 1) requestAnimationFrame(step)
    }
    element.textContent = format.format(0)
    requestAnimationFrame(step)
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const element = entry.target as HTMLElement
        if (element.classList.contains('of-progress')) element.classList.add('is-in')
        else count(element)
        observer.unobserve(element)
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  )
  for (const element of [...counters, ...bars]) observer.observe(element)
  if (bars.length > 0) document.documentElement.classList.add('of-meters-ready')
}

/** Days, hours, minutes and seconds left, none of them below nothing. */
export function remainingOf(milliseconds: number): [number, number, number, number] {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return [
    Math.floor(seconds / 86_400),
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
}

const UNITS = ['day', 'hour', 'minute', 'second'] as const

/** A number and its unit's name, as the page's language says them. */
function unitParts(value: number, unit: string, lang: string | undefined): [string, string] {
  let format: Intl.NumberFormat
  const options: Intl.NumberFormatOptions = { style: 'unit', unit, unitDisplay: 'long' }
  try {
    format = new Intl.NumberFormat(lang, options)
  } catch {
    format = new Intl.NumberFormat(undefined, options)
  }
  const parts = format.formatToParts(value)
  const name = parts.find((part) => part.type === 'unit')?.value ?? `${unit}s`
  const number = parts
    .filter((part) => part.type !== 'unit' && part.type !== 'literal')
    .map((part) => part.value)
    .join('')
  return [number, name]
}

/**
 * Turns a countdown's date into a running count, a second at a time. At the moment itself it shows
 * what the page says then, or stays at nothing.
 */
export function enhanceCountdown(root: HTMLElement): void {
  const until = Date.parse(root.dataset['ofCountdown'] ?? '')
  if (!Number.isFinite(until) || !claim(root)) return
  const date = root.querySelector<HTMLElement>('.of-countdown__date')
  const done = root.querySelector<HTMLElement>('.of-countdown__done')
  const lang = document.documentElement.lang || undefined
  const units = document.createElement('div')
  units.className = 'of-countdown__units'
  units.setAttribute('role', 'timer')
  const boxes = UNITS.map(() => {
    const box = document.createElement('span')
    box.className = 'of-countdown__unit'
    const value = document.createElement('span')
    value.className = 'of-countdown__value'
    const name = document.createElement('span')
    name.className = 'of-countdown__name'
    box.append(value, name)
    units.append(box)
    return { value, name }
  })
  if (date) date.replaceWith(units)
  else root.append(units)

  let timer: ReturnType<typeof setInterval> | null = null
  const tick = () => {
    const left = until - Date.now()
    remainingOf(left).forEach((amount, index) => {
      const [number, name] = unitParts(amount, UNITS[index] as string, lang)
      const box = boxes[index]
      if (!box) return
      box.value.textContent = number
      box.name.textContent = name
    })
    if (left > 0) return
    if (timer !== null) clearInterval(timer)
    if (done) {
      units.hidden = true
      done.hidden = false
    }
  }
  tick()
  if (until > Date.now()) timer = setInterval(tick, 1000)
}

export function enhanceBlocks(root: ParentNode = document): void {
  for (const element of root.querySelectorAll<HTMLElement>('[data-of-tabs]')) enhanceTabs(element)
  for (const element of root.querySelectorAll<HTMLElement>('.of-accordion[data-of-single]'))
    enhanceAccordion(element)
  for (const element of root.querySelectorAll<HTMLElement>('[data-of-slider]'))
    enhanceSlider(element)
  for (const element of root.querySelectorAll<HTMLElement>('[data-of-lightbox]'))
    enhanceLightbox(element)
  for (const element of root.querySelectorAll<HTMLFormElement>('form[data-of-form]'))
    enhanceForm(element)
  for (const element of root.querySelectorAll<HTMLElement>('[data-of-countdown]'))
    enhanceCountdown(element)
  enhanceAnimations(root)
  enhanceMeters(root)
}
