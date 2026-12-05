/**
 * What the kit's pieces do once the page has loaded. Each part looks for its own elements and leaves
 * the page alone when they aren't there, so a theme can use any of them, and every one of them works,
 * more plainly, without this.
 */

const MOBILE_MAX = '(max-width: 56rem)'
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The header takes a deeper shadow, or a solid background, once the page has scrolled. */
function headerState(root: Document) {
  const headers = [...root.querySelectorAll<HTMLElement>('[data-fk-header]')]
  if (headers.length === 0) return
  const update = () => {
    const scrolled = window.scrollY > 8
    for (const header of headers) header.toggleAttribute('data-scrolled', scrolled)
  }
  update()
  window.addEventListener('scroll', update, { passive: true })
}

/** Dropdowns open with their arrow button and close on Escape or a click elsewhere. */
function dropdowns(root: Document) {
  const toggles = [...root.querySelectorAll<HTMLButtonElement>('.fk-sub-toggle')]
  if (toggles.length === 0) return
  const close = (except?: HTMLButtonElement) => {
    for (const toggle of toggles) {
      if (toggle === except) continue
      toggle.setAttribute('aria-expanded', 'false')
      toggle.parentElement?.classList.remove('fk-open')
    }
  }
  for (const toggle of toggles) {
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true'
      close(toggle)
      toggle.setAttribute('aria-expanded', String(open))
      toggle.parentElement?.classList.toggle('fk-open', open)
    })
  }
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const open = toggles.find((toggle) => toggle.getAttribute('aria-expanded') === 'true')
    if (!open) return
    close()
    open.focus()
  })
  root.addEventListener('click', (event) => {
    const target = event.target as Node
    if (!toggles.some((toggle) => toggle.parentElement?.contains(target))) close()
  })
}

/** The phone menu closes on Escape, on a link chosen and when the screen grows past it. */
function mobileMenu(root: Document) {
  const menus = [...root.querySelectorAll<HTMLDetailsElement>('details.fk-mobile')]
  if (menus.length === 0) return
  const wide = window.matchMedia(MOBILE_MAX)
  const sync = () =>
    root.documentElement.classList.toggle(
      'fk-menu-open',
      menus.some((menu) => menu.open),
    )
  for (const menu of menus) {
    menu.addEventListener('toggle', sync)
    menu.addEventListener('click', (event) => {
      if ((event.target as Element).closest('a')) menu.open = false
    })
  }
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    for (const menu of menus) {
      if (!menu.open) continue
      menu.open = false
      menu.querySelector('summary')?.focus()
    }
  })
  wide.addEventListener('change', () => {
    if (!wide.matches) for (const menu of menus) menu.open = false
  })
}

/** "Copy link" buttons appear where the browser can copy, and say when they have. */
function copyLinks(root: Document) {
  if (!navigator.clipboard) return
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-fk-copy]')) {
    const label = button.querySelector('.fk-copy-label')
    const initial = label?.textContent ?? ''
    button.hidden = false
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset['fkCopy'] ?? location.href)
        if (label) label.textContent = button.dataset['fkCopied'] ?? 'Copied'
        button.dataset['copied'] = ''
        window.setTimeout(() => {
          if (label) label.textContent = initial
          delete button.dataset['copied']
        }, 2000)
      } catch {
        if (label) label.textContent = button.dataset['fkCopyFailed'] ?? 'Couldn’t copy'
      }
    })
  }
}

/** The reading bar fills as the post is read. */
function readingProgress(root: Document) {
  const bar = root.querySelector<HTMLElement>('.fk-progress')
  const article = root.querySelector<HTMLElement>('[data-fk-article]')
  if (!bar || !article) return
  bar.hidden = false
  const fill = bar.querySelector<HTMLElement>('.fk-progress-bar')
  let queued = false
  const update = () => {
    queued = false
    const box = article.getBoundingClientRect()
    const total = box.height - window.innerHeight
    const done = total <= 0 ? 1 : Math.min(1, Math.max(0, -box.top / total))
    fill?.style.setProperty('transform', `scaleX(${done})`)
  }
  const queue = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(update)
  }
  update()
  window.addEventListener('scroll', queue, { passive: true })
  window.addEventListener('resize', queue)
}

/** The back-to-top button shows once the page has scrolled a fair way. */
function backToTop(root: Document) {
  const button = root.querySelector<HTMLAnchorElement>('[data-fk-top]')
  if (!button) return
  const update = () => button.toggleAttribute('data-show', window.scrollY > 600)
  update()
  window.addEventListener('scroll', update, { passive: true })
  button.addEventListener('click', (event) => {
    event.preventDefault()
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })
    root.querySelector<HTMLElement>('#content')?.focus({ preventScroll: true })
  })
}

export function enhanceTheme(root: Document) {
  root.documentElement.classList.add('fk-js')
  headerState(root)
  dropdowns(root)
  mobileMenu(root)
  copyLinks(root)
  readingProgress(root)
  backToTop(root)
}
