import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Actor } from '@funa-cms/shared'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { ReactNode } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import {
  createSlotRegistry,
  defineAdminPlugin,
  type EditorSlotProps,
  loadAdminPlugins,
  type SlotRegistry,
} from '../src/admin'
import { type FillError, Slot, SlotProvider } from '../src/react'

const editorProps: EditorSlotProps = {
  postId: 'p1',
  postType: 'post',
  document: {
    title: 'A post',
    status: 'draft',
    contentAst: { type: 'doc', content: [] },
    meta: {},
    canEdit: true,
    setMeta: () => {},
  },
}
const editor: Actor = { id: 'u', role: 'editor' }
const subscriber: Actor = { id: 'u', role: 'subscriber' }

let root: Root | undefined
let container: HTMLElement
const errors: FillError[] = []

const render = (registry: SlotRegistry, ui: ReactNode, actor: Actor | null = editor) => {
  const tree = (
    <SlotProvider registry={registry} actor={actor} onError={(failure) => errors.push(failure)}>
      {ui}
    </SlotProvider>
  )
  act(() => {
    root ??= createRoot(container)
    root.render(tree)
  })
}

const Label = ({ postId }: EditorSlotProps) => <span>panel:{postId}</span>
const title = { title: 'Panel' }

beforeAll(() => {
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

const setup = () => {
  errors.length = 0
  container = document.createElement('div')
  document.body.appendChild(container)
}

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  container?.remove()
})

describe('Slot', () => {
  test('renders nothing when no plugin has filled it', () => {
    setup()
    render(createSlotRegistry(), <Slot name="editor:sidebar" props={editorProps} />)
    expect(container.innerHTML).toBe('')
  })

  test('renders fills in order, passing the slot props', () => {
    setup()
    const registry = createSlotRegistry()
    registry.addFill('editor:sidebar', {
      id: 'late',
      order: 20,
      meta: title,
      component: () => <i>late</i>,
    })
    registry.addFill('editor:sidebar', { id: 'label', meta: title, component: Label })
    registry.addFill('editor:sidebar', {
      id: 'first',
      order: 1,
      meta: title,
      component: () => <i>first</i>,
    })
    render(registry, <Slot name="editor:sidebar" props={editorProps} />)
    expect(container.textContent).toBe('firstpanel:p1late')
  })

  test('supports custom layouts with metadata, such as settings tabs', () => {
    setup()
    const registry = createSlotRegistry()
    registry.addFill('settings:tabs', {
      id: 'seo',
      meta: { label: 'SEO' },
      component: () => <p>seo body</p>,
    })
    render(
      registry,
      <Slot name="settings:tabs">
        {(fills) =>
          fills.map((fill) => (
            <section key={fill.key} data-plugin={fill.plugin ?? 'core'}>
              <h2>{fill.meta.label}</h2>
              {fill.element}
            </section>
          ))
        }
      </Slot>,
    )
    expect(container.querySelector('h2')?.textContent).toBe('SEO')
    expect(container.querySelector('section p')?.textContent).toBe('seo body')
  })

  test('hides fills from roles without the capability, and from signed-out users', () => {
    setup()
    const registry = createSlotRegistry()
    registry.addFill('dashboard:widgets', {
      id: 'stats',
      capability: 'settings.manage',
      meta: { title: 'Stats' },
      component: () => <b>admin-only</b>,
    })
    registry.addFill('dashboard:widgets', {
      id: 'welcome',
      meta: { title: 'Hi' },
      component: () => <b>for-all</b>,
    })

    render(registry, <Slot name="dashboard:widgets" />, subscriber)
    expect(container.textContent).toBe('for-all')

    render(registry, <Slot name="dashboard:widgets" />, null)
    expect(container.textContent).toBe('for-all')

    render(registry, <Slot name="dashboard:widgets" />, { id: 'a', role: 'super_admin' })
    expect(container.textContent).toBe('admin-onlyfor-all')
  })

  test('`when` can limit a fill to certain props', () => {
    setup()
    const registry = createSlotRegistry()
    registry.addFill('editor:sidebar', {
      id: 'events-only',
      meta: title,
      when: ({ postType }) => postType === 'event',
      component: () => <b>event panel</b>,
    })
    render(registry, <Slot name="editor:sidebar" props={editorProps} />)
    expect(container.textContent).toBe('')
    render(registry, <Slot name="editor:sidebar" props={{ ...editorProps, postType: 'event' }} />)
    expect(container.textContent).toBe('event panel')
  })

  test('updates live when a fill is added or removed after mount', () => {
    setup()
    const registry = createSlotRegistry()
    render(registry, <Slot name="editor:sidebar" props={editorProps} />)
    expect(container.textContent).toBe('')

    let remove = () => {}
    act(() => {
      remove = registry.addFill('editor:sidebar', { id: 'label', meta: title, component: Label })
    })
    expect(container.textContent).toBe('panel:p1')

    act(() => remove())
    expect(container.textContent).toBe('')
  })

  test('throws a clear error outside a provider', () => {
    expect(() => renderToString(<Slot name="editor:sidebar" props={editorProps} />)).toThrow(
      'inside <SlotProvider>',
    )
  })

  test('renders on the server too', () => {
    const registry = createSlotRegistry()
    registry.addFill('editor:toolbar', { id: 'b', component: () => <b>tool</b> })
    const html = renderToString(
      <SlotProvider registry={registry} actor={null}>
        <Slot name="editor:toolbar" props={editorProps} />
      </SlotProvider>,
    )
    expect(html).toBe('<b>tool</b>')
  })
})

describe('isolation', () => {
  // React logs caught render errors to the console, which is expected noise in these tests.
  const quietly = (run: () => void) => {
    const original = console.error
    console.error = () => {}
    try {
      run()
    } finally {
      console.error = original
    }
  }

  test('a crashing fill disappears and reports, and its neighbours and the page survive', () => {
    setup()
    const registry = createSlotRegistry()
    const scoped = registry.scoped('buggy')
    scoped.api.addFill('editor:sidebar', {
      id: 'crash',
      meta: title,
      component: () => {
        throw new Error('render bug')
      },
    })
    registry.addFill('editor:sidebar', { id: 'good', meta: title, component: Label })

    quietly(() =>
      render(
        registry,
        <main>
          <h1>Editor</h1>
          <Slot name="editor:sidebar" props={editorProps} />
        </main>,
      ),
    )

    expect(container.querySelector('h1')?.textContent).toBe('Editor')
    expect(container.textContent).toContain('panel:p1')
    expect(errors.length).toBe(1)
    expect(errors[0]?.plugin).toBe('buggy')
    expect(errors[0]?.fill).toBe('buggy:crash')
  })

  test('a crashed fill tries again when the props change', () => {
    setup()
    const registry = createSlotRegistry()
    registry.addFill('editor:sidebar', {
      id: 'picky',
      meta: title,
      component: ({ postId }) => {
        if (postId === 'bad') throw new Error('cannot handle this post')
        return <b>ok:{postId}</b>
      },
    })

    quietly(() =>
      render(registry, <Slot name="editor:sidebar" props={{ ...editorProps, postId: 'bad' }} />),
    )
    expect(container.textContent).toBe('')

    render(registry, <Slot name="editor:sidebar" props={{ ...editorProps, postId: 'good' }} />)
    expect(container.textContent).toBe('ok:good')
  })

  test('a throwing `when` hides that fill and is reported', () => {
    setup()
    const registry = createSlotRegistry()
    registry.scoped('p').api.addFill('editor:sidebar', {
      id: 'bad-when',
      meta: title,
      when: () => {
        throw new Error('bad predicate')
      },
      component: () => <b>hidden</b>,
    })
    registry.addFill('editor:sidebar', { id: 'good', meta: title, component: Label })
    render(registry, <Slot name="editor:sidebar" props={editorProps} />)
    expect(container.textContent).toBe('panel:p1')
    expect(errors[0]?.plugin).toBe('p')
  })
})

describe('registry', () => {
  test('getFills is referentially stable until the slot changes', () => {
    const registry = createSlotRegistry()
    const empty = registry.getFills('editor:toolbar')
    expect(registry.getFills('editor:toolbar')).toBe(empty)
    registry.addFill('editor:toolbar', { id: 'a', component: () => null })
    const one = registry.getFills('editor:toolbar')
    expect(one).not.toBe(empty)
    expect(registry.getFills('editor:toolbar')).toBe(one)
    registry.addFill('dashboard:widgets', { id: 'a', meta: title, component: () => null })
    expect(registry.getFills('editor:toolbar')).toBe(one)
  })

  test('a duplicate id in a slot is refused, but plugins do not clash with each other', () => {
    const registry = createSlotRegistry()
    const fill = { id: 'panel', component: () => null }
    registry.scoped('a').api.addFill('editor:toolbar', fill)
    registry.scoped('b').api.addFill('editor:toolbar', fill)
    expect(() => registry.scoped('a').api.addFill('editor:toolbar', fill)).toThrow('already')
  })
})

describe('loadAdminPlugins', () => {
  test('a plugin that throws is rolled back and reported, and others still load', () => {
    const registry = createSlotRegistry()
    const failures = loadAdminPlugins(
      [
        defineAdminPlugin({
          slug: 'bad',
          setup({ slots }) {
            slots.addFill('editor:toolbar', { id: 'x', component: () => null })
            throw new Error('admin setup failed')
          },
        }),
        defineAdminPlugin({
          slug: 'good',
          setup({ slots }) {
            slots.addFill('editor:toolbar', { id: 'y', component: () => null })
          },
        }),
      ],
      registry,
    )
    expect(failures).toEqual([{ slug: 'bad', message: 'admin setup failed' }])
    expect(registry.getFills('editor:toolbar').map((fill) => fill.key)).toEqual(['good:y'])
  })
})

// Compile-time checks. Each `@ts-expect-error` fails the build if the marked line stops being an error.
export function typeChecks(registry: SlotRegistry) {
  // @ts-expect-error unknown slot
  registry.addFill('editor:nope', { id: 'a', component: () => null })
  // @ts-expect-error the sidebar requires a title
  registry.addFill('editor:sidebar', { id: 'a', component: () => null })
  registry.addFill('editor:sidebar', {
    id: 'a',
    meta: title,
    // @ts-expect-error the component's props must match the slot
    component: ({ nope }: { nope: string }) => <b>{nope}</b>,
  })
  registry.addFill('editor:toolbar', {
    id: 'a',
    // @ts-expect-error unknown capability
    capability: 'post.fly',
    component: () => null,
  })
  return (
    <>
      {/* @ts-expect-error props are required for the sidebar */}
      <Slot name="editor:sidebar" />
      <Slot name="settings:tabs" />
    </>
  )
}
