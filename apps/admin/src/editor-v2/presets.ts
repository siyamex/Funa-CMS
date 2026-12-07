import type { AstNode } from '@funa-cms/shared'

/**
 * Ready-made elements made of the page's ordinary ones: a card, a pricing table, a testimonial, a
 * call to action. Nothing here is a kind of its own, so each is drawn by the website exactly as
 * anything else and every part of it can be changed or taken out. Each call makes new nodes.
 */

type Attrs = Record<string, unknown>

const text = (value: string): AstNode => ({ type: 'text', text: value })
const heading = (level: number, value: string, design?: Attrs): AstNode => ({
  type: 'heading',
  attrs: { level, ...(design ? { design } : {}) },
  content: [text(value)],
})
const paragraph = (value: string, design?: Attrs): AstNode => ({
  type: 'paragraph',
  ...(design ? { attrs: { design } } : {}),
  content: [text(value)],
})
const button = (label: string, style = 'primary'): AstNode => ({
  type: 'buttons',
  content: [{ type: 'button', attrs: { label, style, size: 'medium' } }],
})

/** A box with a soft background, a thin border and rounded corners: what makes a card a card. */
const CARD: Attrs = {
  base: {
    background: 'surface',
    paddingTop: 'large',
    paddingBottom: 'large',
    paddingStart: 'large',
    paddingEnd: 'large',
    borderWidth: 'thin',
    borderStyle: 'solid',
    radius: 'large',
    shadow: 'small',
  },
  hover: 'lift',
}

const boxed = (design: Attrs, ...content: AstNode[]): AstNode => ({
  type: 'column',
  attrs: { design },
  content,
})
const row = (attrs: Attrs, ...content: AstNode[]): AstNode => ({ type: 'columns', attrs, content })

function plan(name: string, price: string, points: string[], featured: boolean): AstNode {
  return boxed(
    featured
      ? {
          ...CARD,
          base: {
            ...(CARD['base'] as Attrs),
            borderWidth: 'medium',
            borderColor: 'accent',
            shadow: 'medium',
          },
        }
      : CARD,
    heading(3, name),
    heading(2, price, { base: { fontSize: 'xxlarge' } }),
    {
      type: 'bulletList',
      content: points.map((point) => ({ type: 'listItem', content: [paragraph(point)] })),
    },
    button('Choose', featured ? 'primary' : 'outline'),
  )
}

export interface ReadyMade {
  id: string
  name: string
  hint: string
  make: () => AstNode
}

export const READY_MADE: readonly ReadyMade[] = [
  {
    id: 'card',
    name: 'Card',
    hint: 'A boxed title, a few words and a button',
    make: () =>
      row(
        { gap: 'medium' },
        boxed(
          CARD,
          heading(3, 'A card’s title'),
          paragraph('A few words about what this card is for.'),
          button('Read more', 'outline'),
        ),
      ),
  },
  {
    id: 'pricing',
    name: 'Pricing',
    hint: 'Three plans side by side',
    make: () =>
      row(
        { gap: 'large' },
        plan('Starter', '$9', ['One site', 'Email help', 'Basic reports'], false),
        plan('Standard', '$29', ['Five sites', 'Priority help', 'Full reports'], true),
        plan('Studio', '$79', ['Unlimited sites', 'A person to call', 'Custom reports'], false),
      ),
  },
  {
    id: 'testimonial',
    name: 'Testimonial',
    hint: 'What a customer said, and who',
    make: () =>
      row(
        { gap: 'medium' },
        boxed(
          CARD,
          { type: 'rating', attrs: { value: 5, label: 'Five out of five' } },
          {
            type: 'blockquote',
            content: [paragraph('Something kind a customer said about working with you.')],
          },
          paragraph('Their name, their role', { base: { fontWeight: 'semibold' } }),
        ),
      ),
  },
  {
    id: 'cta',
    name: 'Call to action',
    hint: 'A line and a button that ask for the next step',
    make: () => ({
      type: 'section',
      attrs: { width: 'wide', padding: 'xlarge', align: 'center', background: 'accent' },
      content: [
        heading(2, 'Ready when you are'),
        paragraph('One sentence on what happens when they click.'),
        button('Get started'),
      ],
    }),
  },
]
