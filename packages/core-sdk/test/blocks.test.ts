import { describe, expect, spyOn, test } from 'bun:test'
import { isPluginBlockType } from '@funa-cms/shared'
import { z } from 'zod'
import { createContentRegistry, html, RegistrationError, raw, renderAst } from '../src'

/** Plugins' blocks: the `html` template, registering and checking them, and drawing them. */

describe('the html template', () => {
  test('escapes every value, but not HTML it made itself, or what raw trusts', () => {
    const name = '<script>"x" & \'y\'</script>'
    const out = html`<p title="${name}">${name}</p>${html`<b>${'&'}</b>`}${raw('<i>ok</i>')}`
    expect(String(out)).toBe(
      '<p title="&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;">&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;</p><b>&amp;</b><i>ok</i>',
    )
  })

  test('lists are joined, and nothing, false or undefined leave no trace', () => {
    expect(String(html`<ul>${['a<', 'b'].map((item) => html`<li>${item}</li>`)}</ul>`)).toBe(
      '<ul><li>a&lt;</li><li>b</li></ul>',
    )
    expect(String(html`${null}${undefined}${false}${0}`)).toBe('0')
  })
})

describe('a plugin block’s type', () => {
  test('is the plugin and the block, lower-case', () => {
    expect(isPluginBlockType('acme:pricing')).toBe(true)
    expect(isPluginBlockType('my-plugin:price-table')).toBe(true)
    for (const type of [
      'paragraph',
      'Acme:pricing',
      'acme:',
      ':pricing',
      'acme:pri cing',
      'a:b:c',
    ]) {
      expect(isPluginBlockType(type)).toBe(false)
    }
    expect(isPluginBlockType(`acme:${'a'.repeat(70)}`)).toBe(false)
  })
})

const pricing = {
  name: 'pricing',
  label: 'Pricing',
  attrs: z.strictObject({ plan: z.string().min(1), price: z.number().int().min(0) }),
  render: ({ plan, price }: { plan: string; price: number }) => html`<p>${plan}: ${price}</p>`,
}

describe('registering a block', () => {
  test('names it for its plugin, and the plugin alone can have it', () => {
    const content = createContentRegistry()
    const acme = content.scoped('acme')
    expect(acme.api.registerBlock(pricing)).toBe('acme:pricing')
    expect(content.getBlock('acme:pricing')?.label).toBe('Pricing')
    expect(content.listBlocks().map((block) => [block.type, block.plugin])).toEqual([
      ['acme:pricing', 'acme'],
    ])
    expect(() => acme.api.registerBlock(pricing)).toThrow(RegistrationError)
    // Another plugin's block of the same name is its own.
    expect(content.scoped('other').api.registerBlock(pricing)).toBe('other:pricing')
  })

  test('refuses a bad name, label, schema or render', () => {
    const api = createContentRegistry().scoped('acme').api
    expect(() => api.registerBlock({ ...pricing, name: 'Price Table' })).toThrow(/lower-case/)
    expect(() => api.registerBlock({ ...pricing, name: 'price_table' })).toThrow(/lower-case/)
    expect(() => api.registerBlock({ ...pricing, label: '  ' })).toThrow(/label/)
    expect(() => api.registerBlock({ ...pricing, attrs: {} as z.ZodType })).toThrow(/Zod/)
    expect(() =>
      api.registerBlock({ ...pricing, render: undefined as unknown as typeof pricing.render }),
    ).toThrow(/render/)
  })

  test('goes when its plugin does, and a closed plugin can’t add more', () => {
    const content = createContentRegistry()
    const acme = content.scoped('acme')
    acme.api.registerBlock(pricing)
    acme.close()
    expect(content.getBlock('acme:pricing')).toBeUndefined()
    expect(() => acme.api.registerBlock({ ...pricing, name: 'again' })).toThrow(/no longer active/)
  })
})

describe('checking and drawing a block', () => {
  const content = createContentRegistry()
  content.scoped('acme').api.registerBlock(pricing)
  content.scoped('acme-broken').api.registerBlock({
    name: 'boom',
    label: 'Boom',
    attrs: z.object({}),
    render: () => {
      throw new Error('fails')
    },
  })

  test('its settings are checked without its design', () => {
    expect(
      content.checkBlock('acme:pricing', { plan: 'Pro', price: 3, design: { hidden: ['phone'] } }),
    ).toEqual({ ok: true, attrs: { plan: 'Pro', price: 3 } })
    const bad = content.checkBlock('acme:pricing', { plan: 'Pro', price: -3 })
    expect(bad?.ok).toBe(false)
    expect(bad && !bad.ok ? bad.message : '').toStartWith('price:')
    expect(content.checkBlock('nobody:pricing', {})).toBeNull()
  })

  test('one no plugin draws is null; refused settings, or a failing render, draw nothing', () => {
    expect(content.renderBlock('acme:pricing', { plan: 'Pro', price: 3 })).toBe('<p>Pro: 3</p>')
    expect(content.renderBlock('nobody:pricing', {})).toBeNull()
    expect(content.renderBlock('acme:pricing', { plan: '' })).toBe('')
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(content.renderBlock('acme-broken:boom', {})).toBe('')
      expect(String(logged.mock.calls[0]?.[0])).toContain('[plugin:acme-broken]')
    } finally {
      logged.mockRestore()
    }
  })

  test('the renderer puts it in core’s box, with its design; without a drawer, keeps only text', () => {
    const doc = {
      type: 'doc' as const,
      content: [
        {
          type: 'acme:pricing',
          attrs: {
            plan: 'Pro',
            price: 3,
            design: { base: { radius: 'large' }, animation: 'rise' },
          },
        },
        { type: 'nobody:thing', content: [{ type: 'text', text: 'kept words' }] },
      ],
    }
    const blocks = (type: string, attrs: Record<string, unknown>) =>
      content.renderBlock(type, attrs)
    expect(renderAst(doc, { blocks })).toBe(
      '<div class="of-block of-block--acme--pricing of-d-br of-anim of-anim--rise" style="--of-d-br:var(--of-radius-large)" data-block="acme:pricing"><p>Pro: 3</p></div>kept words',
    )
    // Without any, as in a theme drawing stored HTML, plugin blocks keep only their text.
    expect(renderAst(doc)).toBe('kept words')
    // And one that draws nothing leaves no empty box.
    expect(
      renderAst(
        { type: 'doc', content: [{ type: 'acme:pricing', attrs: { plan: '' } }] },
        { blocks },
      ),
    ).toBe('')
  })
})
