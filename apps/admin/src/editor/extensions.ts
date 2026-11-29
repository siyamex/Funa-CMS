import type { Device } from '@funa-cms/shared'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import StarterKit from '@tiptap/starter-kit'
import { BlockDesign, layoutExtensions } from './layout-nodes'
import { PreservedBlock } from './preserved-node'

/**
 * An image that remembers which library item it came from, so themes can later offer every resized copy
 * through `srcset`. The renderer ignores the id, so it never reaches the page as an attribute.
 */
const LibraryImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      mediaId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-media-id'),
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes['mediaId'] === 'string'
            ? { 'data-media-id': attributes['mediaId'] }
            : {},
      },
    }
  },
})

/**
 * Exactly what the server's renderer turns into HTML (`core-sdk/src/render.ts`). Anything else would be
 * saved but shown on the site as plain text, so it isn't offered.
 */
export function contentExtensions(
  placeholder: string,
  options: {
    /**
     * Keep an empty paragraph at the end, so there's always somewhere to type after a table or image.
     * Off for the page builder's one-block editors, where it would add a paragraph to every heading.
     */
    trailingParagraph?: boolean
    /** For the page builder: draws each block's own styles as they look on this device. */
    device?: Device
  } = {},
) {
  const { trailingParagraph = true, device = null } = options
  return [
    StarterKit.configure({
      ...(trailingParagraph ? {} : { trailingNode: false }),
      heading: { levels: [2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
        // The renderer drops unsafe links anyway. Refusing them here tells the author at once.
        protocols: ['http', 'https', 'mailto', 'tel'],
        HTMLAttributes: { rel: 'noopener noreferrer' },
      },
    }),
    Subscript,
    Superscript,
    Highlight,
    LibraryImage,
    TableKit.configure({ table: { resizable: false } }),
    // Known here so a page laid out in the page builder keeps its layout when edited as text.
    ...layoutExtensions,
    PreservedBlock,
    BlockDesign.configure({ device }),
    Placeholder.configure({ placeholder }),
  ]
}
