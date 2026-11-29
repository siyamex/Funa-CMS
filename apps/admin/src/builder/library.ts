import type { AstDoc, AstNode, IconName } from '@funa-cms/shared'

/**
 * Ready-made sections and page templates. Each is made of the builder's ordinary elements, in the
 * theme's colours and fonts, with words to replace, so everything in one can be changed as anything
 * else on the page. Each call makes new nodes, since the builder knows nodes by identity.
 */

type Attrs = Record<string, unknown>

const text = (value: string): AstNode => ({ type: 'text', text: value })
const heading = (level: number, value: string, attrs: Attrs = {}): AstNode => ({
  type: 'heading',
  attrs: { level, ...attrs },
  content: [text(value)],
})
const paragraph = (value: string, attrs?: Attrs): AstNode => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  content: [text(value)],
})
const buttons = (
  items: { label: string; style?: string; href?: string }[],
  align?: string,
): AstNode => ({
  type: 'buttons',
  ...(align ? { attrs: { align } } : {}),
  content: items.map((item) => ({
    type: 'button',
    attrs: {
      label: item.label,
      style: item.style ?? 'primary',
      size: 'medium',
      ...(item.href ? { href: item.href } : {}),
    },
  })),
})
const column = (...content: AstNode[]): AstNode => ({ type: 'column', content })
const columns = (attrs: Attrs, ...content: AstNode[]): AstNode => ({
  type: 'columns',
  attrs,
  content,
})
const section = (attrs: Attrs, ...content: AstNode[]): AstNode => ({
  type: 'section',
  attrs,
  content,
})
const icon = (name: IconName): AstNode => ({
  type: 'icon',
  attrs: { name, size: 'medium', design: { base: { textColor: 'accent' } } },
})
const list = (...points: string[]): AstNode => ({
  type: 'bulletList',
  content: points.map((point) => ({ type: 'listItem', content: [paragraph(point)] })),
})
/** An image to choose: the builder asks for one, and the site shows nothing until it's chosen. */
const image = (): AstNode => ({ type: 'image', attrs: { src: '', alt: '' } })

export interface LibraryEntry {
  id: string
  name: string
  description: string
  make: () => AstNode
}

/** Sections, in the order people usually build a page from top to bottom. */
export const SECTIONS: readonly LibraryEntry[] = [
  {
    id: 'hero',
    name: 'Hero',
    description: 'A big welcome, with a button',
    make: () =>
      section(
        {
          width: 'wide',
          padding: 'xlarge',
          minHeight: 'half',
          align: 'center',
          background: 'contrast',
        },
        heading(1, 'Say what you do, in a few words', { design: { base: { fontSize: 'huge' } } }),
        paragraph('One sentence on who it’s for, and why they’ll be glad they came.', {
          design: { base: { fontSize: 'large' } },
        }),
        buttons(
          [
            { label: 'Get started', style: 'primary' },
            { label: 'Find out more', style: 'outline' },
          ],
          'center',
        ),
      ),
  },
  {
    id: 'features',
    name: 'Features',
    description: 'Three strengths, with icons',
    make: () =>
      section(
        { padding: 'large', align: 'center' },
        heading(2, 'Why people choose us'),
        columns(
          { gap: 'large' },
          ...(
            [
              ['star', 'Quality first', 'What makes your work stand out from the rest.'],
              ['clock', 'On time', 'How you keep your promises, every time.'],
              ['heart', 'Made with care', 'What you do that others don’t bother to.'],
            ] as const
          ).map(([name, title, body]) => column(icon(name), heading(3, title), paragraph(body))),
        ),
      ),
  },
  {
    id: 'text-image',
    name: 'Text and image',
    description: 'Words beside a picture',
    make: () =>
      section(
        { padding: 'large' },
        columns(
          { gap: 'large', verticalAlign: 'center' },
          column(
            heading(2, 'Tell your story'),
            paragraph('Where you started, what you believe, and where you’re going next.'),
            buttons([{ label: 'Read more', style: 'link' }]),
          ),
          column(image()),
        ),
      ),
  },
  {
    id: 'stats',
    name: 'Numbers',
    description: 'Four figures that impress',
    make: () =>
      section(
        { padding: 'large', align: 'center', background: 'surface' },
        columns(
          { gap: 'medium', stackOn: 'tablet' },
          ...(
            [
              ['12', 'Years of experience'],
              ['3,400', 'Happy customers'],
              ['98%', 'Would come back'],
              ['24/7', 'Help when you need it'],
            ] as const
          ).map(([figure, label]) =>
            column(
              heading(3, figure, {
                design: { base: { fontSize: 'xxlarge', textColor: 'accent' } },
              }),
              paragraph(label),
            ),
          ),
        ),
      ),
  },
  {
    id: 'testimonials',
    name: 'Testimonials',
    description: 'What customers say',
    make: () =>
      section(
        { padding: 'large' },
        heading(2, 'What people say', { align: 'center' }),
        columns(
          { gap: 'large' },
          ...(
            [
              [
                '“The best decision we made all year. Friendly, fast and thorough.”',
                'Sam Rivera, Rivera & Co',
              ],
              [
                '“They listened, then delivered more than we asked for.”',
                'Ana Costa, Costa Studio',
              ],
              [
                '“I recommend them to everyone I know, and I’ll keep doing it.”',
                'Lee Park, customer since 2021',
              ],
            ] as const
          ).map(([quote, who]) =>
            column({ type: 'blockquote', content: [paragraph(quote)] }, paragraph(`— ${who}`)),
          ),
        ),
      ),
  },
  {
    id: 'team',
    name: 'Team',
    description: 'The people behind it',
    make: () =>
      section(
        { padding: 'large', align: 'center' },
        heading(2, 'Meet the team'),
        columns(
          { gap: 'large' },
          ...(
            [
              ['Alex Morgan', 'Founder'],
              ['Jordan Lee', 'Design'],
              ['Casey Kim', 'Customers'],
            ] as const
          ).map(([name, role]) =>
            column(
              {
                ...image(),
                attrs: { src: '', alt: '', design: { base: { radius: 'full' } } },
              },
              heading(3, name),
              paragraph(role),
            ),
          ),
        ),
      ),
  },
  {
    id: 'pricing',
    name: 'Pricing',
    description: 'Three plans side by side',
    make: () =>
      section(
        { padding: 'large', align: 'center' },
        heading(2, 'Simple prices'),
        columns(
          { gap: 'medium', stackOn: 'tablet' },
          ...(
            [
              ['Starter', '£9 a month', ['One project', 'Email help'], 'outline'],
              ['Plus', '£29 a month', ['Ten projects', 'Help within a day', 'Reports'], 'primary'],
              [
                'Studio',
                '£79 a month',
                ['Everything in Plus', 'A person to call', 'Training'],
                'outline',
              ],
            ] as const
          ).map(([plan, price, points, style]) => ({
            type: 'column',
            attrs: {
              design: {
                base: {
                  background: 'surface',
                  paddingTop: 'medium',
                  paddingBottom: 'medium',
                  radius: 'medium',
                },
              },
            },
            content: [
              heading(3, plan),
              paragraph(price, { design: { base: { fontSize: 'xlarge', fontWeight: 'bold' } } }),
              list(...points),
              buttons([{ label: `Choose ${plan}`, style }], 'center'),
            ],
          })),
        ),
      ),
  },
  {
    id: 'faq',
    name: 'Questions',
    description: 'Answers that open',
    make: () =>
      section({ padding: 'large' }, heading(2, 'Questions people ask', { align: 'center' }), {
        type: 'accordion',
        attrs: { single: true },
        content: [
          ['How long does it take?', 'Most work is done within two weeks of saying yes.'],
          ['What does it cost?', 'It depends on what you need. Ask us for a free estimate.'],
          ['Can I change my mind?', 'Yes. Tell us within 14 days and you pay nothing.'],
        ].map(([label, answer]) => ({
          type: 'accordionItem',
          attrs: { label },
          content: [paragraph(answer as string)],
        })),
      }),
  },
  {
    id: 'cta',
    name: 'Call to action',
    description: 'One clear next step',
    make: () =>
      section(
        { padding: 'xlarge', align: 'center', background: 'accent' },
        heading(2, 'Ready when you are'),
        paragraph('Tell us what you need, and we’ll get back to you today.'),
        buttons([{ label: 'Get in touch', style: 'secondary' }], 'center'),
      ),
  },
  {
    id: 'contact',
    name: 'Contact',
    description: 'How to reach you, and where',
    make: () =>
      section(
        { padding: 'large' },
        columns(
          { gap: 'large' },
          column(
            heading(2, 'Get in touch'),
            paragraph('We answer every message within a working day.'),
            list('hello@example.com', '+44 20 7946 0000', '1 High Street, London'),
            { type: 'socialLinks', attrs: { links: [], size: 'medium', shape: 'circle' } },
          ),
          column({ type: 'map', attrs: { zoom: 15 } }),
        ),
      ),
  },
]

export interface PageTemplate {
  id: string
  name: string
  description: string
  sections: readonly string[]
}

/** Whole pages, made of the sections above. */
export const TEMPLATES: readonly PageTemplate[] = [
  {
    id: 'landing',
    name: 'Landing page',
    description: 'Welcome, strengths, praise and a next step',
    sections: ['hero', 'features', 'testimonials', 'cta'],
  },
  {
    id: 'about',
    name: 'About',
    description: 'Your story, your numbers, your people',
    sections: ['text-image', 'stats', 'team'],
  },
  {
    id: 'services',
    name: 'Services',
    description: 'What you offer, what it costs, and questions',
    sections: ['hero', 'features', 'pricing', 'faq', 'cta'],
  },
  {
    id: 'contact',
    name: 'Contact',
    description: 'Questions, then how to reach you',
    sections: ['faq', 'contact'],
  },
]

export function sectionFor(id: string): AstNode | null {
  return SECTIONS.find((entry) => entry.id === id)?.make() ?? null
}

/** A template's page, every section new. */
export function templateDoc(template: PageTemplate): AstDoc {
  return {
    type: 'doc',
    content: template.sections
      .map((id) => sectionFor(id))
      .filter((node): node is AstNode => node !== null),
  }
}
