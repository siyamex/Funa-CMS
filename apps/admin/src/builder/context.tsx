import type { ThemeListItem } from '@funa-cms/core-sdk'
import type { RenderListing, RenderPost, RenderSite } from '@funa-cms/core-sdk/render'
import { type AstDoc, type AstNode, type Device, isPluginBlockType } from '@funa-cms/shared'
import { type CSSProperties, createContext, useContext } from 'react'
import type { Path } from './model'

/** What every part of the builder shares: the page, the selection, and the one way to change things. */
export interface BuilderState {
  doc: AstDoc
  /** The element the settings are for: the one picked last. */
  selectedId: string | null
  /** Every element picked, with Shift or Ctrl held for more than one. Includes `selectedId`. */
  selectedIds: readonly string[]
  /** Picks one element, or with `add`, adds it to those picked, or takes it out if it's there. */
  select: (id: string | null, options?: { add?: boolean }) => void
  /** The device previewed, whose styles the Style tab changes. */
  device: Device
  setDevice: (device: Device) => void
  /** What was copied, ready to paste, or null. */
  clipboard: AstNode[] | null
  /** What can be done to the elements picked, from the settings' buttons and from shortcuts. */
  commands: {
    copy: () => void
    paste: () => void
    pasteStyle: () => void
    duplicate: () => void
    remove: () => void
  }
  /** The theme's colours by name, as `#rrggbb`, where known. */
  palette: Record<string, string>
  /**
   * Makes a change. `key` groups quick changes to one thing, such as typing in one block, into one
   * step to undo.
   */
  change: (make: (doc: AstDoc) => AstDoc, key?: string) => void
  editable: boolean
  /** The block being typed in, and how many blocks its editor now holds after pressing Enter. */
  editing: { id: string; count: number } | null
  setEditingCount: (id: string, count: number) => void
  /** Bumped by undo and redo, so an open text editor reloads what the page now says. */
  revision: number
  /** Where a drag in progress would land: before or after the block with this id. */
  dropHint: { id: string; after: boolean } | null
  /** Opens the media library to choose an image, then calls back with the node's new settings. */
  chooseImage: (onChosen: (attrs: Record<string, unknown>) => void) => void
  /**
   * The site's title, tagline and menus, when building a header or footer, which show them. Null for
   * a page: its content is drawn once, when saved, so it can't hold them.
   */
  site: RenderSite | null
  /** Whether saved sections can be kept in sync here: not inside a saved section itself. */
  allowSynced: boolean
  /** Puts elements after what's picked, or at the end, and picks them. */
  insert: (nodes: readonly AstNode[]) => void
  /** The theme's look, as the page shows it, for previews beside it. */
  look: CSSProperties
  /** Which of the blog's templates is being built, if one is: it offers that template's elements. */
  template: 'single' | 'archive' | null
  /** A real post or list, and lists of posts, for a template's elements to show while it's built. */
  sample: TemplateSample
  /** Whether HTML elements can be added and their code changed: only with `code.manage`. */
  canWriteCode: boolean
}

/** What a template's elements show in the builder: a post or list of the site's own, where it has one. */
export interface TemplateSample {
  post?: RenderPost
  listing?: RenderListing
  lists?: Record<string, ThemeListItem[]>
}

export const BuilderContext = createContext<BuilderState | null>(null)

export function useBuilder(): BuilderState {
  const state = useContext(BuilderContext)
  if (!state) throw new Error('useBuilder is only for inside the page builder')
  return state
}

/** People's words for the builder's blocks, as the outline and settings name them. */
export function labelOf(node: AstNode | AstDoc): string {
  switch (node.type) {
    case 'doc':
      return 'Page'
    case 'section':
      return 'Section'
    case 'columns':
      return `${node.content?.length ?? 0} columns`
    case 'column':
      return 'Column'
    case 'heading':
      return `Heading ${typeof node.attrs?.['level'] === 'number' ? node.attrs['level'] : 2}`
    case 'paragraph':
      return 'Text'
    case 'bulletList':
    case 'orderedList':
      return 'List'
    case 'blockquote':
      return 'Quote'
    case 'codeBlock':
      return 'Code'
    case 'horizontalRule':
      return 'Divider'
    case 'table':
      return 'Table'
    case 'image':
      return 'Image'
    case 'buttons':
      return 'Buttons'
    case 'button':
      return 'Button'
    case 'spacer':
      return 'Space'
    case 'gallery':
      return 'Gallery'
    case 'embed':
      return 'Video'
    case 'tabs':
      return 'Tabs'
    case 'tab':
      return 'Tab'
    case 'accordion':
      return 'Accordion'
    case 'accordionItem':
      return 'Item'
    case 'slider':
      return 'Slider'
    case 'icon':
      return 'Icon'
    case 'socialLinks':
      return 'Social links'
    case 'counter':
      return 'Counter'
    case 'countdown':
      return 'Countdown'
    case 'progressBar':
      return 'Progress bar'
    case 'notice':
      return 'Notice'
    case 'rating':
      return 'Star rating'
    case 'iconBox':
      return 'Icon box'
    case 'map':
      return 'Map'
    case 'html':
      return 'HTML'
    case 'audio':
      return 'Audio'
    case 'savedSection':
      return 'Saved section'
    case 'searchForm':
      return 'Search box'
    case 'form':
      return 'Form'
    case 'formField':
      return 'Field'
    case 'postTitle':
      return 'Post title'
    case 'postMeta':
      return 'Post details'
    case 'postImage':
      return 'Featured image'
    case 'postContent':
      return 'Post content'
    case 'postTerms':
      return 'Categories and tags'
    case 'tableOfContents':
      return 'Table of contents'
    case 'shareLinks':
      return 'Share links'
    case 'archiveTitle':
      return 'List title'
    case 'pagination':
      return 'Page links'
    case 'postList': {
      const source = node.attrs?.['source']
      return source === 'listing'
        ? 'The list’s posts'
        : source === 'related'
          ? 'Related posts'
          : 'Recent posts'
    }
    case 'siteTitle':
      return 'Site title'
    case 'siteMenu':
      return 'Menu'
    case 'copyright':
      return 'Copyright'
    default:
      if (isPluginBlockType(node.type)) return pluginLabels.get(node.type) ?? 'Plugin block'
      return node.type
  }
}

/** Plugin blocks' labels, as their plugins give them, for the outline and settings to name them. */
const pluginLabels = new Map<string, string>()

export function rememberPluginLabels(entries: readonly { type: string; label: string }[]): void {
  for (const entry of entries) pluginLabels.set(entry.type, entry.label)
}

/** How the outline and settings name each device. */
export const DEVICE_NAMES = { desktop: 'desktops', tablet: 'tablets', phone: 'phones' } as const

/** A few words of a block's text, so the outline can tell blocks of the same kind apart. */
export function excerptOf(node: AstNode): string {
  if (node.type === 'button') {
    return typeof node.attrs?.['label'] === 'string' ? node.attrs['label'] : ''
  }
  if (node.type === 'siteMenu') {
    return typeof node.attrs?.['menu'] === 'string' ? node.attrs['menu'] : ''
  }
  if (node.type === 'form') {
    return typeof node.attrs?.['name'] === 'string' ? node.attrs['name'] : ''
  }
  if (node.type === 'tab' || node.type === 'accordionItem' || node.type === 'formField') {
    return typeof node.attrs?.['label'] === 'string' ? node.attrs['label'] : ''
  }
  if (node.type === 'icon') {
    return typeof node.attrs?.['name'] === 'string' ? node.attrs['name'] : ''
  }
  if (node.type === 'map' || node.type === 'audio' || node.type === 'html') {
    return typeof node.attrs?.['title'] === 'string' ? node.attrs['title'] : ''
  }
  // Widgets keep their words in their settings: the outline names each by its title or label.
  if (node.type === 'iconBox' || node.type === 'notice') {
    return typeof node.attrs?.['title'] === 'string' ? node.attrs['title'] : ''
  }
  if (['counter', 'countdown', 'progressBar', 'rating'].includes(node.type)) {
    return typeof node.attrs?.['label'] === 'string' ? node.attrs['label'] : ''
  }
  let text = ''
  const walk = (each: AstNode) => {
    if (text.length > 40) return
    if (each.type === 'text') text += each.text ?? ''
    for (const child of each.content ?? []) walk(child)
  }
  if (['heading', 'paragraph', 'bulletList', 'orderedList', 'blockquote'].includes(node.type)) {
    walk(node)
  }
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

export type { Path }
