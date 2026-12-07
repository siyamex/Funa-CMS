import {
  type AstDoc,
  type AstNode,
  choiceKinds,
  DEFAULT_HTML_HEIGHT,
  DEFAULT_MAP_ZOOM,
  DEFAULT_MENU,
  type FormFieldKind,
  isPluginBlockType,
  listingElementTypes,
  newFormKey,
  postElementTypes,
  type SitePartSlug,
  siteElementTypes,
} from '@funa-cms/shared'

/**
 * The page builder's model: a document of sections, and every change the builder can make to it, as
 * plain functions that return a new document and leave the old one as it was. Undo keeps old ones.
 *
 * Nodes have no ids in the stored document, but the builder needs to know a node as the same one while
 * it's dragged, edited or selected. So ids live beside the document, keyed by the node object, and a
 * node keeps its id when a change rebuilds it.
 */

export type Path = number[]

const ids = new WeakMap<object, string>()
let lastId = 0

/** The builder's id for a node: the same for as long as the node is, through every change. */
export function idOf(node: object): string {
  let id = ids.get(node)
  if (!id) {
    lastId += 1
    id = `n${lastId}`
    ids.set(node, id)
  }
  return id
}

/** Gives `next` the id `previous` had, for a node rebuilt by a change. */
function sameId<T extends object>(previous: object, next: T): T {
  ids.set(next, idOf(previous))
  return next
}

// ---------------------------------------------------------------------------------------------------
// What can go where
// ---------------------------------------------------------------------------------------------------

/** Blocks of content: what a section or column holds. */
export const CONTENT_TYPES = new Set([
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'image',
  'buttons',
  'spacer',
  'gallery',
  'embed',
  'tabs',
  'accordion',
  'slider',
  'icon',
  'socialLinks',
  'counter',
  'progressBar',
  'countdown',
  'notice',
  'rating',
  'iconBox',
  'map',
  'audio',
  'html',
  'searchForm',
  'form',
])

/** What a tab or an accordion item holds: content, though not more tabs or accordions inside. */
const holdsItemContent = (type: string) =>
  holdsContent(type) && type !== 'tabs' && type !== 'accordion'

/**
 * The site's own title, menus and copyright line, for a header or footer. They sit where content does,
 * but only a header or footer is drawn with the site's details, so only those offer them.
 */
export const SITE_TYPES: ReadonlySet<string> = new Set(siteElementTypes)

/**
 * What the blog's templates show: a post's title, details, words and links, and lists of posts. They
 * draw only in a template, header or footer, which the server draws with the post or list in view.
 */
export const POST_TYPES: ReadonlySet<string> = new Set(postElementTypes)
export const LISTING_TYPES: ReadonlySet<string> = new Set([...listingElementTypes, 'postList'])

// A plugin's block sits wherever content does; it holds nothing itself.
const holdsContent = (type: string) =>
  CONTENT_TYPES.has(type) ||
  SITE_TYPES.has(type) ||
  POST_TYPES.has(type) ||
  LISTING_TYPES.has(type) ||
  isPluginBlockType(type)

/**
 * What the page itself holds: sections, and saved sections kept in sync, which are sections drawn from
 * elsewhere.
 */
export const isSectionLevel = (type: string) => type === 'section' || type === 'savedSection'

/** The builder's containers, with what each holds. The page itself holds only sections. */
export function canContain(parentType: string, childType: string): boolean {
  switch (parentType) {
    case 'doc':
      return isSectionLevel(childType)
    case 'section':
      return holdsContent(childType) || childType === 'columns'
    case 'column':
      return holdsContent(childType)
    case 'columns':
      return childType === 'column'
    case 'buttons':
      return childType === 'button'
    case 'gallery':
    case 'slider':
      return childType === 'image'
    case 'form':
      return childType === 'formField'
    case 'tabs':
      return childType === 'tab'
    case 'accordion':
      return childType === 'accordionItem'
    case 'tab':
    case 'accordionItem':
      return holdsItemContent(childType)
    default:
      return false
  }
}

const CONTAINERS: ReadonlySet<string> = new Set([
  'doc',
  'section',
  'columns',
  'column',
  'buttons',
  'gallery',
  'slider',
  'tabs',
  'tab',
  'accordion',
  'accordionItem',
  'form',
])

export const isContainer = (type: string) => CONTAINERS.has(type)

// ---------------------------------------------------------------------------------------------------
// Finding nodes
// ---------------------------------------------------------------------------------------------------

type Node = AstDoc | AstNode

export function nodeAt(doc: AstDoc, path: Path): Node | undefined {
  let node: Node | undefined = doc
  for (const index of path) node = node?.content?.[index]
  return node
}

/** Where the node with this id is, or null when it's gone. */
export function pathOf(doc: AstDoc, id: string): Path | null {
  if (id === 'doc') return []
  const walk = (nodes: readonly AstNode[], at: Path): Path | null => {
    for (const [index, node] of nodes.entries()) {
      const here = [...at, index]
      if (ids.get(node) === id) return here
      const inside = walk(node.content ?? [], here)
      if (inside) return inside
    }
    return null
  }
  return walk(doc.content, [])
}

const isWithin = (path: Path, ancestor: Path) =>
  path.length > ancestor.length && ancestor.every((index, at) => path[at] === index)

// ---------------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------------

/** Rebuilds the nodes along `path`, so only they are new and everything beside them is shared. */
function changeChildren(
  doc: AstDoc,
  parent: Path,
  change: (children: AstNode[]) => AstNode[],
): AstDoc {
  const rebuild = (node: Node, depth: number): Node => {
    if (depth === parent.length) {
      const next = { ...node, content: change([...(node.content ?? [])]) }
      return node.type === 'doc' ? next : sameId(node, next)
    }
    const index = parent[depth] as number
    const children = [...(node.content ?? [])]
    const child = children[index]
    if (!child) return node
    children[index] = rebuild(child, depth + 1) as AstNode
    const next = { ...node, content: children }
    return node.type === 'doc' ? next : sameId(node, next)
  }
  return rebuild(doc, 0) as AstDoc
}

const parentOf = (path: Path) => path.slice(0, -1)
const indexOf = (path: Path) => path[path.length - 1] as number

/** Sets a node's settings. `undefined` or `null` takes one away. */
export function setAttrs(doc: AstDoc, path: Path, changes: Record<string, unknown>): AstDoc {
  return changeChildren(doc, parentOf(path), (children) => {
    const node = children[indexOf(path)]
    if (!node) return children
    const attrs: Record<string, unknown> = { ...(node.attrs ?? {}) }
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined || value === null) delete attrs[key]
      else attrs[key] = value
    }
    const next: AstNode = { ...node }
    if (Object.keys(attrs).length > 0) next.attrs = attrs
    else delete next.attrs
    children[indexOf(path)] = sameId(node, next)
    return children
  })
}

/**
 * Replaces `count` nodes from `path` with `nodes`, keeping the first's id on the first that replaces
 * it. Nodes the parent can't hold are left out. For a text block being typed in, which can become more
 * than one block when the author presses Enter.
 */
export function replaceRange(doc: AstDoc, path: Path, count: number, nodes: AstNode[]): AstDoc {
  const parent = nodeAt(doc, parentOf(path))
  if (!parent) return doc
  const allowed = nodes.filter((node) => canContain(parent.type, node.type))
  return changeChildren(doc, parentOf(path), (children) => {
    const first = children[indexOf(path)]
    const [lead, ...rest] = allowed
    const replacement = lead && first ? [sameId(first, lead), ...rest] : allowed
    children.splice(indexOf(path), count, ...replacement)
    return children
  })
}

export function removeAt(doc: AstDoc, path: Path): AstDoc {
  if (path.length === 0) return doc
  return changeChildren(doc, parentOf(path), (children) => {
    children.splice(indexOf(path), 1)
    return children
  })
}

/** Puts `node` into the container at `parent`, or refuses with null when it can't hold it. */
export function insertAt(doc: AstDoc, parent: Path, index: number, node: AstNode): AstDoc | null {
  const container = nodeAt(doc, parent)
  if (!container || !canContain(container.type, node.type)) return null
  return changeChildren(doc, parent, (children) => {
    children.splice(Math.max(0, Math.min(index, children.length)), 0, node)
    return children
  })
}

/**
 * Moves a node to `index` in another container, or along in its own. The index is where it ends up,
 * as if it had already been taken out. Refused, with null, where the container can't hold it, or where
 * that would put a node inside itself.
 */
export function moveTo(doc: AstDoc, from: Path, parent: Path, index: number): AstDoc | null {
  if (from.length === 0) return null
  if (isWithin(parent, from) || parent.join() === from.join()) return null
  const node = nodeAt(doc, from) as AstNode | undefined
  const container = nodeAt(doc, parent)
  if (!node || !container || !canContain(container.type, node.type)) return null
  const removed = removeAt(doc, from)
  // Taking the node out shifts what follows it in the same parent, including the destination.
  const adjusted = [...parent]
  const fromParent = parentOf(from)
  if (
    adjusted.length > fromParent.length &&
    fromParent.every((at, depth) => adjusted[depth] === at)
  ) {
    const depth = fromParent.length
    if ((adjusted[depth] as number) > indexOf(from))
      adjusted[depth] = (adjusted[depth] as number) - 1
  }
  return insertAt(removed, adjusted, index, node)
}

/** A deep copy with new ids, so the copy is a node of its own. */
export function cloneFresh(node: AstNode): AstNode {
  const copy: AstNode = { ...node }
  if (node.attrs) copy.attrs = structuredClone(node.attrs)
  // A copied form is a new form: what's sent with it is kept apart from the original's.
  if (node.type === 'form' && copy.attrs) copy.attrs['formId'] = newFormKey(16)
  if (node.marks) copy.marks = structuredClone(node.marks)
  if (node.content) copy.content = node.content.map(cloneFresh)
  return copy
}

/** A copy of a node, just after it. */
export function duplicateAt(doc: AstDoc, path: Path): { doc: AstDoc; copy: AstNode } | null {
  const node = nodeAt(doc, path) as AstNode | undefined
  if (!node || path.length === 0) return null
  const copy = cloneFresh(node)
  const next = insertAt(doc, parentOf(path), indexOf(path) + 1, copy)
  return next ? { doc: next, copy } : null
}

/** One place up or down among its siblings, or null at the end. */
export function nudge(doc: AstDoc, path: Path, by: -1 | 1): AstDoc | null {
  const parent = nodeAt(doc, parentOf(path))
  const target = indexOf(path) + by
  if (!parent || target < 0 || target >= (parent.content?.length ?? 0)) return null
  return moveTo(doc, path, parentOf(path), target)
}

// ---------------------------------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------------------------------

/**
 * Sets how many columns a row has. New ones start with a line of text; content of columns taken away
 * moves into the last one kept, so nothing is lost. Widths go back to equal shares.
 */
export function setColumnCount(doc: AstDoc, path: Path, count: number): AstDoc {
  return changeChildren(doc, parentOf(path), (siblings) => {
    const row = siblings[indexOf(path)]
    if (!row) return siblings
    const columns = (row.content ?? []).map((column) => {
      const { attrs: _attrs, ...rest } = column
      return sameId(column, rest)
    })
    while (columns.length < count) columns.push(createElement('column'))
    if (columns.length > count) {
      const removed = columns.splice(count)
      const last = columns[count - 1] as AstNode
      columns[count - 1] = sameId(last, {
        ...last,
        content: [...(last.content ?? []), ...removed.flatMap((column) => column.content ?? [])],
      })
    }
    siblings[indexOf(path)] = sameId(row, { ...row, content: columns })
    return siblings
  })
}

/** Sets each column's share of the row, in percent, or equal shares for null. */
export function setColumnWidths(doc: AstDoc, path: Path, widths: readonly number[] | null): AstDoc {
  return changeChildren(doc, parentOf(path), (siblings) => {
    const row = siblings[indexOf(path)]
    if (!row) return siblings
    const columns = (row.content ?? []).map((column, index) => {
      const width = widths?.[index]
      const { attrs: _attrs, ...rest } = column
      const next: AstNode = width === undefined ? rest : { ...rest, attrs: { width } }
      return sameId(column, next)
    })
    siblings[indexOf(path)] = sameId(row, { ...row, content: columns })
    return siblings
  })
}

// ---------------------------------------------------------------------------------------------------
// New elements
// ---------------------------------------------------------------------------------------------------

export type ElementKind =
  | 'section'
  | 'columns-2'
  | 'columns-3'
  | 'column'
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'image'
  | 'buttons'
  | 'button'
  | 'spacer'
  | 'divider'
  | 'gallery'
  | 'video'
  | 'site-title'
  | 'menu'
  | 'copyright'
  | 'search'
  | 'recent-posts'
  | 'post-title'
  | 'post-meta'
  | 'post-image'
  | 'post-content'
  | 'post-terms'
  | 'toc'
  | 'share'
  | 'related-posts'
  | 'archive-title'
  | 'post-grid'
  | 'pagination'
  | 'form'
  | 'tabs'
  | 'accordion'
  | 'slider'
  | 'icon'
  | 'social'
  | 'counter'
  | 'progress'
  | 'countdown'
  | 'notice'
  | 'rating'
  | 'icon-box'
  | 'map'
  | 'audio'
  | 'html'

const text = (value: string): AstNode => ({ type: 'text', text: value })
const paragraph = (value: string): AstNode => ({ type: 'paragraph', content: [text(value)] })

/** A new element, as dropped from the palette, with words to replace rather than an empty box. */
export function createElement(kind: ElementKind): AstNode {
  switch (kind) {
    case 'section':
      return {
        type: 'section',
        attrs: { padding: 'large' },
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [text('A new section')] },
          paragraph('Say what this part of the page is about.'),
        ],
      }
    case 'columns-2':
    case 'columns-3':
      return {
        type: 'columns',
        content: Array.from({ length: kind === 'columns-2' ? 2 : 3 }, () =>
          createElement('column'),
        ),
      }
    case 'column':
      return {
        type: 'column',
        content: [
          { type: 'heading', attrs: { level: 3 }, content: [text('A heading')] },
          paragraph('A few words about it.'),
        ],
      }
    case 'heading':
      return { type: 'heading', attrs: { level: 2 }, content: [text('A heading')] }
    case 'paragraph':
      return paragraph('Write something here.')
    case 'list':
      return {
        type: 'bulletList',
        content: ['One point', 'Another point'].map((point) => ({
          type: 'listItem',
          content: [paragraph(point)],
        })),
      }
    case 'quote':
      return { type: 'blockquote', content: [paragraph('A quotation worth repeating.')] }
    case 'image':
      // Chosen from the library straight after it's added. Without one, the site shows nothing.
      return { type: 'image', attrs: { src: '', alt: '' } }
    case 'buttons':
      return { type: 'buttons', content: [createElement('button')] }
    case 'button':
      return { type: 'button', attrs: { label: 'Find out more', style: 'primary', size: 'medium' } }
    case 'spacer':
      return { type: 'spacer', attrs: { size: 'medium' } }
    case 'divider':
      return { type: 'horizontalRule' }
    case 'gallery':
      return { type: 'gallery', attrs: { columns: 3 }, content: [] }
    case 'video':
      return { type: 'embed', attrs: { provider: 'youtube', id: '' } }
    case 'tabs':
      return { type: 'tabs', content: [newTab(1), newTab(2)] }
    case 'accordion':
      return {
        type: 'accordion',
        content: [
          newAccordionItem('A question people ask', 'The answer, in a sentence or two.'),
          newAccordionItem('Another question', 'Another answer.'),
        ],
      }
    case 'slider':
      // Images are chosen straight after it's added, as for a gallery.
      return { type: 'slider', attrs: { aspect: 'wide' }, content: [] }
    case 'icon':
      return { type: 'icon', attrs: { name: 'star', size: 'medium' } }
    case 'social':
      return { type: 'socialLinks', attrs: { links: [], size: 'medium', shape: 'plain' } }
    case 'counter':
      return { type: 'counter', attrs: { value: 250, suffix: '+', label: 'Happy customers' } }
    case 'countdown':
      // A week from now, so it shows something counting until the real date is picked.
      return {
        type: 'countdown',
        attrs: {
          until: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          label: 'Starts in',
          done: 'It has begun',
        },
      }
    case 'progress':
      return { type: 'progressBar', attrs: { label: 'A skill', percent: 80 } }
    case 'notice':
      return {
        type: 'notice',
        attrs: { tone: 'info', title: 'Good to know', text: 'A short message worth noticing.' },
      }
    case 'rating':
      return { type: 'rating', attrs: { value: 5, label: 'Loved by our customers' } }
    case 'icon-box':
      return {
        type: 'iconBox',
        attrs: {
          icon: 'sparkle',
          title: 'A feature',
          text: 'A sentence or two about why it matters.',
        },
      }
    case 'map':
      return { type: 'map', attrs: { zoom: DEFAULT_MAP_ZOOM } }
    case 'audio':
      return { type: 'audio', attrs: { src: '' } }
    case 'html':
      return { type: 'html', attrs: { code: '', height: DEFAULT_HTML_HEIGHT } }
    case 'search':
      return { type: 'searchForm', attrs: {} }
    case 'form':
      return {
        type: 'form',
        attrs: { formId: newFormKey(16), name: 'Contact form', submitLabel: 'Send' },
        content: [
          newField('text', 'Your name', true),
          newField('email', 'Your email', true),
          newField('textarea', 'Message', true),
        ],
      }
    case 'recent-posts':
      return {
        type: 'postList',
        attrs: { source: 'recent', count: 3, layout: 'list', showImage: false },
      }
    case 'post-title':
      return { type: 'postTitle', attrs: { level: 1 } }
    case 'post-meta':
      return { type: 'postMeta', attrs: { date: true, author: true, readingTime: true } }
    case 'post-image':
      return { type: 'postImage', attrs: {} }
    case 'post-content':
      return { type: 'postContent', attrs: {} }
    case 'post-terms':
      return { type: 'postTerms', attrs: { taxonomy: 'all' } }
    case 'toc':
      return { type: 'tableOfContents', attrs: { depth: 3 } }
    case 'share':
      return { type: 'shareLinks', attrs: { size: 'small', shape: 'circle' } }
    case 'related-posts':
      return {
        type: 'postList',
        attrs: { source: 'related', count: 3, layout: 'grid', columns: 3 },
      }
    case 'archive-title':
      return { type: 'archiveTitle', attrs: { level: 1 } }
    case 'post-grid':
      return { type: 'postList', attrs: { source: 'listing', layout: 'grid', columns: 3 } }
    case 'pagination':
      return { type: 'pagination', attrs: {} }
    case 'site-title':
      return { type: 'siteTitle', attrs: { tagline: false } }
    case 'menu':
      return { type: 'siteMenu', attrs: { menu: DEFAULT_MENU, layout: 'row' } }
    case 'copyright':
      return { type: 'copyright', attrs: { text: '' } }
  }
}

/** A new field for a form, with a name of its own. */
export function newField(kind: FormFieldKind, label: string, required = false): AstNode {
  return {
    type: 'formField',
    attrs: {
      name: newFormKey(10),
      kind,
      label,
      required,
      ...((choiceKinds as readonly string[]).includes(kind)
        ? { options: ['First choice', 'Second choice'] }
        : {}),
    },
  }
}

/** A new tab, numbered among the others, with words to replace. */
export function newTab(number: number): AstNode {
  return {
    type: 'tab',
    attrs: { label: `Tab ${number}` },
    content: [paragraph(`What the reader sees under tab ${number}.`)],
  }
}

export function newAccordionItem(label = 'A new question', answer = 'Its answer.'): AstNode {
  return { type: 'accordionItem', attrs: { label }, content: [paragraph(answer)] }
}

/**
 * What a new header or footer starts with, to change rather than build from nothing: the site's
 * title beside its main menu, or its footer menu above the copyright line.
 */
export function starterPart(part: SitePartSlug): AstDoc {
  const column = (...content: AstNode[]): AstNode => ({ type: 'column', content })
  if (part === 'single') {
    return {
      type: 'doc',
      content: [
        {
          type: 'section',
          attrs: { padding: 'large', align: 'center' },
          content: [
            { type: 'postTerms', attrs: { taxonomy: 'category', align: 'center' } },
            { type: 'postTitle', attrs: { level: 1, align: 'center' } },
            {
              type: 'postMeta',
              attrs: { date: true, author: true, readingTime: true, align: 'center' },
            },
            createElement('post-image'),
          ],
        },
        { type: 'section', attrs: { padding: 'small' }, content: [createElement('post-content')] },
        {
          type: 'section',
          attrs: { padding: 'medium' },
          content: [{ type: 'postTerms', attrs: { taxonomy: 'tag' } }, createElement('share')],
        },
        {
          type: 'section',
          attrs: { padding: 'large', background: 'surface' },
          content: [
            { type: 'heading', attrs: { level: 2 }, content: [text('Read next')] },
            createElement('related-posts'),
          ],
        },
      ],
    }
  }
  if (part === 'archive') {
    return {
      type: 'doc',
      content: [
        {
          type: 'section',
          attrs: { padding: 'large' },
          content: [createElement('archive-title')],
        },
        {
          type: 'section',
          attrs: { padding: 'small' },
          content: [createElement('post-grid'), createElement('pagination')],
        },
      ],
    }
  }
  if (part === 'header') {
    return {
      type: 'doc',
      content: [
        {
          type: 'section',
          attrs: { width: 'wide', padding: 'small' },
          content: [
            {
              type: 'columns',
              attrs: { stackOn: 'phone', verticalAlign: 'center' },
              content: [
                column(createElement('site-title')),
                column({
                  type: 'siteMenu',
                  attrs: { menu: DEFAULT_MENU, layout: 'row', align: 'end' },
                }),
              ],
            },
          ],
        },
      ],
    }
  }
  return {
    type: 'doc',
    content: [
      {
        type: 'section',
        attrs: { width: 'wide', padding: 'medium', background: 'surface' },
        content: [
          { type: 'siteMenu', attrs: { menu: 'footer', layout: 'row' } },
          { type: 'copyright', attrs: { text: '' } },
        ],
      },
    ],
  }
}

/** Leaves out elements of these types, wherever they are, for a place that can't draw them. */
export function withoutTypes(nodes: readonly AstNode[], types: ReadonlySet<string>): AstNode[] {
  return nodes.flatMap((node) => {
    if (types.has(node.type)) return []
    return node.content ? [{ ...node, content: withoutTypes(node.content, types) }] : [node]
  })
}

/** Leaves out saved sections kept in sync, for a saved section itself, which can't hold one. */
export function withoutSyncedSections(nodes: readonly AstNode[]): AstNode[] {
  return nodes.filter((node) => node.type !== 'savedSection')
}

/** Leaves out the site's elements, recursively, for content drawn without the site's details. */
export function withoutSiteElements(nodes: readonly AstNode[]): AstNode[] {
  return nodes.flatMap((node) => {
    if (SITE_TYPES.has(node.type)) return []
    return node.content ? [{ ...node, content: withoutSiteElements(node.content) }] : [node]
  })
}

/**
 * Where a new element goes when added by clicking rather than dragging: after the selected element,
 * or into the selected container, or else at the end of the page. Content that can't sit on the page
 * itself gets a section of its own. Returns the new document and where the element landed.
 */
export function addElement(
  doc: AstDoc,
  selected: Path | null,
  node: AstNode,
): { doc: AstDoc; path: Path } {
  // A column or a button away from a row of them comes in a row of its own.
  const fitted = fitForContent(node)
  if (selected) {
    const near =
      placeNear(doc, selected, node) ?? (fitted !== node ? placeNear(doc, selected, fitted) : null)
    if (near) return near
    // Inside a section that can't hold it here: add to the section around it.
    const sectionPath = selected.slice(0, 1)
    const section = nodeAt(doc, sectionPath)
    if (section?.type === 'section' && canContain('section', fitted.type)) {
      const count = section.content?.length ?? 0
      const next = insertAt(doc, sectionPath, count, fitted)
      if (next) return { doc: next, path: [...sectionPath, count] }
    }
  }
  const wrapped = isSectionLevel(fitted.type)
    ? fitted
    : ({ type: 'section', content: [fitted] } satisfies AstNode)
  const index = selected?.length ? (selected[0] as number) + 1 : doc.content.length
  const next = insertAt(doc, [], index, wrapped) as AstDoc
  return { doc: next, path: isSectionLevel(fitted.type) ? [index] : [index, 0] }
}

/** After the selected node, or else at the end of it when it's a container that can hold `node`. */
function placeNear(doc: AstDoc, selected: Path, node: AstNode): { doc: AstDoc; path: Path } | null {
  const here = nodeAt(doc, selected)
  if (!here) return null
  if (selected.length > 0) {
    const parent = parentOf(selected)
    const container = nodeAt(doc, parent)
    if (container && canContain(container.type, node.type)) {
      const next = insertAt(doc, parent, indexOf(selected) + 1, node)
      if (next) return { doc: next, path: [...parent, indexOf(selected) + 1] }
    }
  }
  if (canContain(here.type, node.type)) {
    const count = here.content?.length ?? 0
    const next = insertAt(doc, selected, count, node)
    if (next) return { doc: next, path: [...selected, count] }
  }
  return null
}

/** What a node needs around it to sit in a section: a row for a column, a row of buttons for a button. */
function fitForContent(node: AstNode): AstNode {
  if (node.type === 'column') return { type: 'columns', content: [node] }
  if (node.type === 'button') return { type: 'buttons', content: [node] }
  if (node.type === 'tab') return { type: 'tabs', content: [node] }
  if (node.type === 'accordionItem') return { type: 'accordion', content: [node] }
  if (node.type === 'formField') {
    return { type: 'form', attrs: { formId: newFormKey(16), name: 'Form' }, content: [node] }
  }
  return node
}

// ---------------------------------------------------------------------------------------------------
// Several at once
// ---------------------------------------------------------------------------------------------------

/**
 * The paths of the nodes with these ids, in page order, leaving out any inside another one listed:
 * deleting or copying a section already takes what's in it.
 */
export function outermostPaths(doc: AstDoc, ids: readonly string[]): Path[] {
  const paths = ids
    .map((id) => pathOf(doc, id))
    .filter((path): path is Path => path !== null && path.length > 0)
  const outer = paths.filter((path) => !paths.some((other) => isWithin(path, other)))
  const unique = [...new Map(outer.map((path) => [path.join(), path])).values()]
  return unique.sort(comparePaths)
}

function comparePaths(a: Path, b: Path): number {
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    const difference = (a[at] as number) - (b[at] as number)
    if (difference !== 0) return difference
  }
  return a.length - b.length
}

/** Removes every node listed, last first, so removing one never moves the next. */
export function removeMany(doc: AstDoc, ids: readonly string[]): AstDoc {
  return outermostPaths(doc, ids)
    .reverse()
    .reduce((current, path) => removeAt(current, path), doc)
}

/** A copy of each node listed, just after it. The copies come back in page order. */
export function duplicateMany(
  doc: AstDoc,
  ids: readonly string[],
): { doc: AstDoc; copies: AstNode[] } {
  let current = doc
  const copies: AstNode[] = []
  for (const path of outermostPaths(doc, ids).reverse()) {
    const done = duplicateAt(current, path)
    if (!done) continue
    current = done.doc
    copies.unshift(done.copy)
  }
  return { doc: current, copies }
}

/** The nodes listed, outermost only, in page order, as they are now. */
export function nodesOf(doc: AstDoc, ids: readonly string[]): AstNode[] {
  return outermostPaths(doc, ids).map((path) => nodeAt(doc, path) as AstNode)
}

/**
 * Pastes copies of `nodes` after the selected node, each after the one before, by the same rules as
 * adding an element. Returns the new document and the pasted nodes, which have ids of their own.
 */
export function pasteNodes(
  doc: AstDoc,
  selected: Path | null,
  nodes: readonly AstNode[],
): { doc: AstDoc; pasted: AstNode[] } {
  let current = doc
  let at = selected
  const pasted: AstNode[] = []
  for (const node of nodes) {
    const copy = cloneFresh(node)
    const done = addElement(current, at, copy)
    current = done.doc
    at = done.path
    pasted.push(nodeAt(current, done.path) as AstNode)
  }
  return { doc: current, pasted }
}

/**
 * A page of text as one section, so the builder can lay it out. A page already in sections stays as it
 * is; anything between its sections goes into one of its own, since the builder places only sections.
 */
export function toDesigned(doc: AstDoc): AstDoc {
  if (doc.content.length === 0) return { type: 'doc', content: [createElement('section')] }
  if (doc.content.every((node) => isSectionLevel(node.type))) return doc
  const content: AstNode[] = []
  let loose: AstNode[] = []
  const closeLoose = () => {
    if (loose.length > 0) content.push({ type: 'section', content: loose })
    loose = []
  }
  for (const node of doc.content) {
    if (isSectionLevel(node.type)) {
      closeLoose()
      content.push(node)
    } else {
      loose.push(node)
    }
  }
  closeLoose()
  return { ...doc, content }
}

// ---------------------------------------------------------------------------------------------------
// Dropping
// ---------------------------------------------------------------------------------------------------

/** A droppable for a container's own space, so an empty one can still take something. */
export const containerDropId = (id: string) => `in:${id}`

export interface DropPlace {
  parent: Path
  index: number
}

/**
 * Where a dragged node of `type` lands when let go over `overId`. Over a node whose container can hold
 * it: in that node's place. Over a container that can hold it: at its end. Otherwise it climbs out to
 * the nearest level that can, and goes beside what it was over there, so a section dropped anywhere on
 * another section goes next to it. `after` is true when it was let go over the lower half of the node,
 * for when it moves to a container it wasn't in. Null where nothing can hold it.
 */
export function dropPlace(
  doc: AstDoc,
  type: string,
  overId: string,
  activePath: Path | null,
  after = false,
): DropPlace | null {
  const sameParentAs = (parent: Path) =>
    activePath !== null && parentOf(activePath).join() === parent.join()
  if (overId.startsWith('in:')) {
    const parent = pathOf(doc, overId.slice(3))
    const container = parent ? nodeAt(doc, parent) : undefined
    if (parent && container && canContain(container.type, type)) {
      const count = container.content?.length ?? 0
      // Moving along within the same container: at the end means the last place, once it's out.
      return { parent, index: sameParentAs(parent) ? count - 1 : count }
    }
    if (!parent || !container || parent.length === 0) return null
    // As if over the container's last spot, so climbing starts with the container itself.
    return climb(doc, type, [...parent, container.content?.length ?? 0], activePath, after)
  }
  const overPath = pathOf(doc, overId)
  if (!overPath || overPath.length === 0) return null
  const overNode = nodeAt(doc, overPath) as AstNode
  const parent = parentOf(overPath)
  const container = nodeAt(doc, parent)
  if (container && canContain(container.type, type)) {
    // Within the same container, it takes the place of the one it's over, as lists reorder.
    if (sameParentAs(parent)) return { parent, index: indexOf(overPath) }
    return { parent, index: indexOf(overPath) + (after ? 1 : 0) }
  }
  if (canContain(overNode.type, type)) {
    return { parent: overPath, index: overNode.content?.length ?? 0 }
  }
  return climb(doc, type, overPath, activePath, after)
}

/** Out from `from` to the nearest level that can hold `type`, beside the ancestor there. */
function climb(
  doc: AstDoc,
  type: string,
  from: Path,
  activePath: Path | null,
  after: boolean,
): DropPlace | null {
  for (let depth = from.length - 1; depth >= 1; depth -= 1) {
    const ancestor = from.slice(0, depth)
    const parent = parentOf(ancestor)
    const holder = nodeAt(doc, parent)
    if (!holder || !canContain(holder.type, type)) continue
    const index = indexOf(ancestor) + (after ? 1 : 0)
    // Moving along within the same parent, the index counts once the node is out.
    const sameParent = activePath !== null && parentOf(activePath).join() === parent.join()
    if (sameParent && indexOf(activePath as Path) < index) return { parent, index: index - 1 }
    return { parent, index }
  }
  return null
}

/**
 * Applies a drop: moves the dragged node, or adds a new one from the palette. A new element that can't
 * go where it was dropped, but could in a section, gets a section of its own after the one it was
 * dropped on. Returns the new document and the dropped node's path, or null when it can't go there.
 */
export function applyDrop(
  doc: AstDoc,
  dragged: { id: string } | { node: AstNode },
  overId: string,
  after = false,
): { doc: AstDoc; path: Path } | null {
  if ('id' in dragged) {
    const from = pathOf(doc, dragged.id)
    if (!from || from.length === 0) return null
    const node = nodeAt(doc, from) as AstNode
    const place = dropPlace(doc, node.type, overId, from, after)
    if (!place) return null
    const next = moveTo(doc, from, place.parent, place.index)
    if (!next) return null
    const path = pathOf(next, dragged.id)
    return path ? { doc: next, path } : null
  }
  const { node } = dragged
  const place = dropPlace(doc, node.type, overId, null, after)
  if (place) {
    const next = insertAt(doc, place.parent, place.index, node)
    if (next) return { doc: next, path: [...place.parent, place.index] }
  }
  if (node.type !== 'section' && canContain('section', node.type)) {
    const overPath = overId.startsWith('in:') ? pathOf(doc, overId.slice(3)) : pathOf(doc, overId)
    const index = overPath && overPath.length > 0 ? (overPath[0] as number) + 1 : doc.content.length
    const next = insertAt(doc, [], index, { type: 'section', content: [node] })
    if (next) return { doc: next, path: [index, 0] }
  }
  if (isSectionLevel(node.type)) {
    const overPath = overId.startsWith('in:') ? pathOf(doc, overId.slice(3)) : pathOf(doc, overId)
    const index = overPath && overPath.length > 0 ? (overPath[0] as number) : doc.content.length
    const next = insertAt(doc, [], index, node)
    if (next) return { doc: next, path: [index] }
  }
  return null
}

// ---------------------------------------------------------------------------------------------------
// Undo and redo
// ---------------------------------------------------------------------------------------------------

export interface History {
  past: AstDoc[]
  present: AstDoc
  future: AstDoc[]
  /** Typing in one block is one step to undo, not one per letter. */
  lastKey: string | null
  lastAt: number
}

export const MAX_HISTORY = 100
/** Changes with the same key this close together are one step. */
export const COALESCE_MS = 1000

export const startHistory = (doc: AstDoc): History => ({
  past: [],
  present: doc,
  future: [],
  lastKey: null,
  lastAt: 0,
})

export function record(
  history: History,
  next: AstDoc,
  key: string | null = null,
  now = Date.now(),
): History {
  if (next === history.present) return history
  const coalesce = key !== null && key === history.lastKey && now - history.lastAt < COALESCE_MS
  return {
    past: coalesce ? history.past : [...history.past, history.present].slice(-MAX_HISTORY),
    present: next,
    future: [],
    lastKey: key,
    lastAt: now,
  }
}

export function undo(history: History): History {
  const previous = history.past.at(-1)
  if (!previous) return history
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    lastKey: null,
    lastAt: 0,
  }
}

export function redo(history: History): History {
  const next = history.future[0]
  if (!next) return history
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
    lastKey: null,
    lastAt: 0,
  }
}
