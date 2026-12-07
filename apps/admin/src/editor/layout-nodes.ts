import { designPresentation } from '@funa-cms/core-sdk/render'
import { cleanDesign, type Device } from '@funa-cms/shared'
import { Extension, mergeAttributes, Node } from '@tiptap/react'

/**
 * The page builder's layout blocks, as the text editor knows them: sections, columns, buttons,
 * spacers, galleries and videos. ProseMirror drops any node, and any attribute, its schema doesn't
 * name, so without these a page laid out in sections would lose its layout the moment someone opened it
 * here. Text inside them stays editable; how they look is the page builder's business.
 *
 * Every setting is kept as a `data-of-*` attribute holding JSON, so copying a section and pasting it
 * keeps its settings too. What each setting may be is up to the renderer, which drops anything else.
 */

/** A setting that survives the editor unchanged: stored on the node, and in HTML when copied. */
function setting(name: string) {
  const attribute = `data-of-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
  return {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const raw = element.getAttribute(attribute)
      if (raw === null) return null
      try {
        return JSON.parse(raw) as unknown
      } catch {
        return null
      }
    },
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes[name] === null || attributes[name] === undefined
        ? {}
        : { [attribute]: JSON.stringify(attributes[name]) },
  }
}

const settings = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, setting(name)]))

/** A container block, editable inside, outlined so the author can see where it begins and ends. */
function container(
  name: string,
  content: string,
  names: string[],
  options: { group?: string; label: string },
) {
  return Node.create({
    name,
    ...(options.group ? { group: options.group } : {}),
    content,
    defining: true,
    isolating: true,
    addAttributes: () => settings(...names),
    parseHTML: () => [{ tag: `div[data-type="of-${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': `of-${name}`,
        class: `editor-layout editor-${name}`,
        'data-label': options.label,
      }),
      0,
    ],
  })
}

export const Section = container(
  'section',
  'block+',
  [
    'width',
    'padding',
    'minHeight',
    'align',
    'anchor',
    'background',
    'backgroundSrc',
    'backgroundMediaId',
    'overlay',
    'dir',
    'design',
  ],
  { group: 'block', label: 'Section' },
)

export const Columns = container(
  'columns',
  'column+',
  ['gap', 'stackOn', 'verticalAlign', 'design'],
  {
    group: 'block',
    label: 'Columns',
  },
)

export const Column = container('column', 'block+', ['width', 'design'], { label: 'Column' })

export const Buttons = container('buttons', 'button+', ['align', 'design'], {
  group: 'block',
  label: 'Buttons',
})

export const Gallery = container('gallery', 'image+', ['columns', 'gap', 'lightbox', 'design'], {
  group: 'block',
  label: 'Gallery',
})

/** A block with nothing to type in: shown as a labelled box, changed in the page builder. */
function atom(name: string, names: string[], describe: (attrs: Record<string, unknown>) => string) {
  return Node.create({
    name,
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes: () => settings(...names),
    parseHTML: () => [{ tag: `div[data-type="of-${name}"]` }],
    renderHTML: ({ HTMLAttributes, node }) => [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': `of-${name}`,
        class: `editor-layout editor-${name}`,
      }),
      describe(node.attrs),
    ],
  })
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

export const Button = atom(
  'button',
  ['label', 'href', 'style', 'size', 'newTab', 'design'],
  (attrs) => (text(attrs['label']) ? `Button: ${text(attrs['label'])}` : 'Button'),
)

export const Spacer = atom('spacer', ['size', 'design'], (attrs) =>
  text(attrs['size']) ? `Space (${text(attrs['size'])})` : 'Space',
)

export const Embed = atom('embed', ['provider', 'id', 'title', 'design'], (attrs) => {
  const provider = text(attrs['provider']) === 'vimeo' ? 'Vimeo' : 'YouTube'
  return text(attrs['title']) ? `${provider} video: ${text(attrs['title'])}` : `${provider} video`
})

export const Tabs = container('tabs', 'tab+', ['headingLevel', 'design'], {
  group: 'block',
  label: 'Tabs',
})

export const Tab = container('tab', 'block+', ['label'], { label: 'Tab' })

export const Accordion = container('accordion', 'accordionItem+', ['single', 'design'], {
  group: 'block',
  label: 'Accordion',
})

export const AccordionItem = container('accordionItem', 'block+', ['label', 'open'], {
  label: 'Item',
})

export const Slider = container('slider', 'image+', ['aspect', 'label', 'design'], {
  group: 'block',
  label: 'Slider',
})

export const Form = container(
  'form',
  'formField+',
  ['formId', 'name', 'submitLabel', 'successMessage', 'design'],
  {
    group: 'block',
    label: 'Form',
  },
)

export const FormFieldNode = atom(
  'formField',
  ['name', 'kind', 'label', 'required', 'placeholder', 'help', 'options'],
  (attrs) => (text(attrs['label']) ? `Field: ${text(attrs['label'])}` : 'Field'),
)

export const Icon = atom('icon', ['name', 'size', 'label', 'align', 'design'], (attrs) =>
  text(attrs['name']) ? `Icon: ${text(attrs['name'])}` : 'Icon',
)

export const SocialLinks = atom(
  'socialLinks',
  ['links', 'size', 'shape', 'align', 'design'],
  () => 'Social links',
)

export const Counter = atom(
  'counter',
  ['value', 'prefix', 'suffix', 'label', 'align', 'design'],
  (attrs) => (text(attrs['label']) ? `Counter: ${text(attrs['label'])}` : 'Counter'),
)

export const Countdown = atom(
  'countdown',
  ['until', 'label', 'done', 'align', 'design'],
  (attrs) => (text(attrs['label']) ? `Countdown: ${text(attrs['label'])}` : 'Countdown'),
)

export const ProgressBar = atom('progressBar', ['label', 'percent', 'design'], (attrs) =>
  text(attrs['label']) ? `Progress bar: ${text(attrs['label'])}` : 'Progress bar',
)

export const Notice = atom('notice', ['tone', 'title', 'text', 'design'], (attrs) =>
  text(attrs['title']) ? `Notice: ${text(attrs['title'])}` : 'Notice',
)

export const Rating = atom('rating', ['value', 'label', 'align', 'design'], () => 'Star rating')

export const IconBox = atom(
  'iconBox',
  ['icon', 'title', 'text', 'href', 'linkLabel', 'layout', 'align', 'design'],
  (attrs) => (text(attrs['title']) ? `Icon box: ${text(attrs['title'])}` : 'Icon box'),
)

export const MapBlock = atom('map', ['lat', 'lon', 'zoom', 'title', 'height', 'design'], (attrs) =>
  text(attrs['title']) ? `Map: ${text(attrs['title'])}` : 'Map',
)

/** Kept whole, code and all, though the text editor can't change it. */
export const HtmlBlock = atom('html', ['code', 'height', 'title', 'design'], (attrs) =>
  text(attrs['title']) ? `HTML: ${text(attrs['title'])}` : 'HTML',
)

export const Audio = atom('audio', ['src', 'mediaId', 'title', 'design'], (attrs) =>
  text(attrs['title']) ? `Audio: ${text(attrs['title'])}` : 'Audio',
)

const templateElement = (name: string, names: string[], label: string) =>
  atom(name, [...names, 'design'], () => label)

export const SearchForm = templateElement('searchForm', ['label', 'placeholder'], 'Search box')
export const PostTitle = templateElement('postTitle', ['level', 'align'], 'Post title')
export const PostMeta = templateElement(
  'postMeta',
  ['date', 'updated', 'author', 'readingTime', 'align'],
  'Post details',
)
export const PostImage = templateElement('postImage', [], 'Featured image')
export const PostContent = templateElement('postContent', [], 'Post content')
export const PostTerms = templateElement('postTerms', ['taxonomy', 'align'], 'Categories and tags')
export const TableOfContents = templateElement(
  'tableOfContents',
  ['depth', 'title'],
  'Table of contents',
)
export const ShareLinks = templateElement(
  'shareLinks',
  ['networks', 'size', 'shape', 'align'],
  'Share links',
)
export const ArchiveTitle = templateElement('archiveTitle', ['level', 'align'], 'List title')
export const Pagination = templateElement('pagination', ['align'], 'Page links')
export const PostList = templateElement(
  'postList',
  ['source', 'count', 'layout', 'columns', 'headingLevel', 'showImage', 'showDate', 'showExcerpt'],
  'Posts',
)

export const SavedSection = atom('savedSection', ['ref'], () => 'Saved section, kept in sync')

export const SiteTitle = atom('siteTitle', ['tagline', 'align', 'design'], () => 'Site title')

export const SiteMenu = atom('siteMenu', ['menu', 'layout', 'label', 'align', 'design'], (attrs) =>
  text(attrs['menu']) ? `Menu: ${text(attrs['menu'])}` : 'Menu',
)

export const Copyright = atom('copyright', ['text', 'align', 'design'], () => 'Copyright line')

/** Centred or end-aligned paragraphs and headings, as the page builder sets them. */
export const BlockAlignment = Extension.create({
  name: 'blockAlignment',
  addGlobalAttributes: () => [
    {
      types: ['paragraph', 'heading'],
      attributes: {
        align: {
          default: null,
          parseHTML: (element: HTMLElement) => {
            const value = element.getAttribute('data-of-align')
            return value === 'center' || value === 'end' || value === 'start' ? value : null
          },
          renderHTML: (attributes: Record<string, unknown>) =>
            attributes['align'] === 'center' || attributes['align'] === 'end'
              ? {
                  'data-of-align': attributes['align'],
                  style: `text-align: ${attributes['align']}`,
                }
              : {},
        },
      },
    },
  ],
})

/** The text blocks the page builder can style; layout blocks keep their design as a setting above. */
export const DESIGNED_TEXT_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'image',
  'table',
]

/**
 * An element's own styles from the page builder, kept on text blocks through the editor. In the page
 * builder, where a block is typed in place, they're drawn as on the site for the device previewed;
 * elsewhere they're only kept, since the text editor shows words, not design.
 */
export const BlockDesign = Extension.create<{ device: Device | null }>({
  name: 'blockDesign',
  addOptions: () => ({ device: null }),
  addGlobalAttributes() {
    const { device } = this.options
    return [
      {
        types: DESIGNED_TEXT_TYPES,
        attributes: {
          design: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const raw = element.getAttribute('data-of-design')
              if (raw === null) return null
              try {
                return cleanDesign(JSON.parse(raw))
              } catch {
                return null
              }
            },
            renderHTML: (attributes: Record<string, unknown>) => {
              const design = cleanDesign(attributes['design'])
              if (!design) return {}
              const kept = { 'data-of-design': JSON.stringify(design) }
              if (!device) return kept
              const look = designPresentation({ design }, device)
              return {
                ...kept,
                class: look.classNames.join(' '),
                style: Object.entries(look.style)
                  .map(([name, value]) => `${name}: ${value}`)
                  .join('; '),
              }
            },
          },
        },
      },
    ]
  },
})

export const layoutExtensions = [
  Section,
  Columns,
  Column,
  Buttons,
  Button,
  Spacer,
  Gallery,
  Embed,
  Tabs,
  Tab,
  Accordion,
  AccordionItem,
  Slider,
  Form,
  FormFieldNode,
  Icon,
  SocialLinks,
  Counter,
  ProgressBar,
  Countdown,
  Notice,
  Rating,
  IconBox,
  MapBlock,
  HtmlBlock,
  Audio,
  SavedSection,
  SearchForm,
  PostTitle,
  PostMeta,
  PostImage,
  PostContent,
  PostTerms,
  TableOfContents,
  ShareLinks,
  ArchiveTitle,
  Pagination,
  PostList,
  SiteTitle,
  SiteMenu,
  Copyright,
  BlockAlignment,
]
