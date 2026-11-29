import { afterEach, describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { enhanceCommentForm } from '../../../themes/kit/src/comments/enhance'

/**
 * The comment form's script, in a document of its own. happy-dom isn't registered globally, so the
 * site tests in the same run keep Bun's fetch and Response.
 */
const FORM = `
<div id="respond">
  <p data-sign-in-note>Please sign in to comment.</p>
  <form method="post" action="/api/comments/form" data-comment-form data-require-sign-in="REQUIRE">
    <input type="hidden" name="postId" value="01J00000000000000000000001">
    <input type="hidden" name="parentId" value="">
    <textarea name="content"></textarea>
    <div data-guest-fields>
      <input name="authorName">
      <input name="authorEmail" type="email">
      <input name="authorUrl" type="url">
    </div>
    <p data-signed-in hidden></p>
    <input name="website">
    <p data-form-error hidden></p>
    <button type="submit">Post comment</button>
  </form>
</div>`

const windows: Window[] = []
afterEach(async () => {
  for (const view of windows.splice(0)) await view.happyDOM.close()
})

interface Call {
  url: string
  body: string | null
  accept: string | null
}

function setUp(options: {
  requireSignIn?: boolean
  me?: { name: string } | null
  answer?: Response | Error
}) {
  const view = new Window({ url: 'https://site.example/2025/03/hello' })
  windows.push(view)
  view.document.body.innerHTML = FORM.replace('REQUIRE', options.requireSignIn ? 'true' : 'false')
  const form = view.document.querySelector('form') as unknown as HTMLFormElement
  const calls: Call[] = []
  const visited: string[] = []
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      body: init?.body ? String(init.body) : null,
      accept: new Headers(init?.headers).get('accept'),
    })
    if (url === '/api/me') {
      return options.me ? Response.json(options.me) : Response.json({ error: {} }, { status: 401 })
    }
    if (options.answer instanceof Error) throw options.answer
    return options.answer ?? Response.json({ location: '/2025/03/hello?comment=pending#respond' })
  }) as typeof fetch
  const ready = enhanceCommentForm(form, {
    fetch: fetchStub,
    navigate: (url) => visited.push(url.href),
  })
  const field = (name: string) =>
    form.querySelector(`[name="${name}"]`) as unknown as HTMLInputElement
  const submit = async () => {
    form.dispatchEvent(
      new view.Event('submit', { cancelable: true, bubbles: true }) as unknown as Event,
    )
    // Let the handler's awaits finish.
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const errorText = () => {
    const box = form.querySelector('[data-form-error]') as unknown as HTMLElement
    return box.hidden ? null : box.textContent
  }
  return { view, form, ready, calls, visited, field, submit, errorText }
}

describe('the comment form script', () => {
  test('a guest’s comment is sent as a form, and they go where the server says', async () => {
    const page = setUp({})
    await page.ready
    page.field('content').value = 'Hello there'
    page.field('authorName').value = 'Grace'
    page.field('authorEmail').value = 'grace@example.com'
    await page.submit()
    const post = page.calls.find((call) => call.url.endsWith('/api/comments/form'))
    expect(post?.accept).toBe('application/json')
    const sent = new URLSearchParams(post?.body ?? '')
    expect(sent.get('content')).toBe('Hello there')
    expect(sent.get('authorName')).toBe('Grace')
    expect(sent.get('postId')).toBe('01J00000000000000000000001')
    expect(page.visited).toEqual(['https://site.example/2025/03/hello?comment=pending#respond'])
  })

  test('a problem shows beside the form, keeping the text, and the button works again', async () => {
    const page = setUp({
      answer: Response.json({ location: '/2025/03/hello?comment_error=rate_limited#respond' }),
    })
    await page.ready
    page.field('content').value = 'Keep me'
    await page.submit()
    expect(page.errorText()).toBe(
      'You’re commenting very quickly. Please wait a minute and try again.',
    )
    expect(page.field('content').value).toBe('Keep me')
    expect(page.visited).toEqual([])
    const button = page.form.querySelector('button') as unknown as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  test('a failed request or an odd answer gets the general message', async () => {
    const offline = setUp({ answer: new Error('offline') })
    await offline.ready
    await offline.submit()
    expect(offline.errorText()).toBe('Your comment couldn’t be posted. Please try again.')
    const broken = setUp({ answer: new Response('nope', { status: 500 }) })
    await broken.ready
    await broken.submit()
    expect(broken.errorText()).toBe('Your comment couldn’t be posted. Please try again.')
  })

  test('a signed-in reader isn’t asked for a name or email, and those aren’t sent', async () => {
    const page = setUp({ me: { name: 'Ada' }, requireSignIn: true })
    await page.ready
    const guest = page.form.querySelector('[data-guest-fields]') as unknown as HTMLElement
    expect(guest.hidden).toBe(true)
    const signedIn = page.form.querySelector('[data-signed-in]') as unknown as HTMLElement
    expect(signedIn.hidden).toBe(false)
    expect(signedIn.textContent).toBe('Commenting as Ada.')
    const note = page.view.document.querySelector('[data-sign-in-note]') as unknown as HTMLElement
    expect(note.hidden).toBe(true)
    page.field('content').value = 'From Ada'
    page.field('authorName').value = 'ignored'
    await page.submit()
    const sent = new URLSearchParams(
      page.calls.find((call) => call.url.endsWith('/form'))?.body ?? '',
    )
    expect(sent.has('authorName')).toBe(false)
    expect(sent.get('content')).toBe('From Ada')
  })

  test('where signing in is needed, a signed-out reader sees only the sign-in note', async () => {
    const page = setUp({ requireSignIn: true })
    await page.ready
    expect(page.form.hidden).toBe(true)
    const open = setUp({ requireSignIn: false })
    await open.ready
    expect(open.form.hidden).toBe(false)
  })
})
