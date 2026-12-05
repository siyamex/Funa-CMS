import { errorMessage, genericError } from './messages'

export interface EnhanceOptions {
  fetch?: typeof fetch
  /** Loads a page. Separate so tests can watch it. */
  navigate?: (url: URL) => void
}

/** Goes to `target`, reloading even when only the fragment differs from where the reader is. */
function navigateIn(view: Window, target: URL): void {
  const here = view.location
  if (target.pathname === here.pathname && target.search === here.search) {
    here.hash = target.hash
    here.reload()
  } else {
    here.assign(target.href)
  }
}

/**
 * Makes the comment form nicer where scripts run, without being needed:
 * - a signed-in reader isn't asked for a name and email, which the server takes from their account;
 * - a problem shows beside the form, keeping what was typed, rather than after a page load.
 */
export async function enhanceCommentForm(
  form: HTMLFormElement,
  options: EnhanceOptions = {},
): Promise<void> {
  // The form's own window, rather than the global one, so this works in any document.
  const view = form.ownerDocument.defaultView
  if (!view) return
  const fetchImpl = options.fetch ?? view.fetch.bind(view)
  const navigate = options.navigate ?? ((target: URL) => navigateIn(view, target))
  const errorBox = form.querySelector<HTMLElement>('[data-form-error]')
  const guestFields = form.querySelector<HTMLElement>('[data-guest-fields]')
  const signedIn = form.querySelector<HTMLElement>('[data-signed-in]')
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  const signInNote = form.parentElement?.querySelector<HTMLElement>('[data-sign-in-note]') ?? null
  // The language the page speaks, which the form carries.
  const lang = form.dataset['lang']

  const showError = (message: string | null) => {
    if (!errorBox) return
    errorBox.textContent = message ?? ''
    errorBox.hidden = message === null
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    showError(null)
    if (button) button.disabled = true
    try {
      const body = new URLSearchParams()
      for (const [name, value] of new view.FormData(form)) {
        if (typeof value === 'string') body.append(name, value)
      }
      const response = await fetchImpl(form.action, {
        method: 'POST',
        body,
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`The server answered ${response.status}`)
      const { location } = (await response.json()) as { location?: unknown }
      if (typeof location !== 'string') throw new Error('No location in the answer')
      const target = new URL(location, view.location.href)
      const code = target.searchParams.get('comment_error')
      if (code !== null) {
        showError(errorMessage(code, lang))
        if (button) button.disabled = false
        return
      }
      navigate(target)
    } catch {
      showError(genericError(lang))
      if (button) button.disabled = false
    }
  })

  // Who's reading. A failure leaves the form as the page sent it, which works for everyone.
  try {
    const response = await fetchImpl('/api/me', { headers: { accept: 'application/json' } })
    if (!response.ok) {
      // Not signed in, on a site where that's needed: the form would only be refused.
      if (form.dataset['requireSignIn'] === 'true') form.hidden = true
      return
    }
    const me = (await response.json()) as { name?: unknown }
    if (guestFields) {
      guestFields.hidden = true
      // Disabled fields are neither required nor sent.
      for (const input of guestFields.querySelectorAll('input')) input.disabled = true
    }
    if (signedIn && typeof me.name === 'string' && me.name !== '') {
      signedIn.textContent = (form.dataset['commentingAs'] ?? 'Commenting as {name}.').replace(
        '{name}',
        me.name,
      )
      signedIn.hidden = false
    }
    if (signInNote) signInNote.hidden = true
  } catch {
    // Offline or blocked: the plain form still works.
  }
}
