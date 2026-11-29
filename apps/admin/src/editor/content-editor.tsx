import type { EditorDocument } from '@funa-cms/core-sdk/admin'
import { Slot } from '@funa-cms/core-sdk/react'
import { type AstDoc, isSafeUrl } from '@funa-cms/shared'
import {
  type Editor,
  EditorContent,
  type JSONContent,
  useEditor,
  useEditorState,
} from '@tiptap/react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { imageForPost } from '../media/media'
import { MediaPicker, type PickedMedia } from '../media/media-picker'
import { contentExtensions } from './extensions'
import { unwrapUnknown, wrapUnknown } from './preserved'

export interface ContentEditorProps {
  initialContent: AstDoc
  onChange: (document: AstDoc) => void
  /** The post's direction, or the site's when the post has none. */
  direction: 'ltr' | 'rtl'
  editable: boolean
  postId: string | null
  postType: string
  /** Offers inserting images from the library, for people who may browse it. */
  canInsertImages?: boolean
  /** The post as plugins' toolbar buttons see it. Without it, as for an old version, they don't show. */
  document?: EditorDocument | undefined
}

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={`btn btn-ghost btn-sm min-w-8 px-2 ${active ? 'btn-active' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Keeps the selection in the document while the button is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function LinkForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const current = editor.getAttributes('link')['href']
  const [href, setHref] = useState(typeof current === 'string' ? current : '')
  const [error, setError] = useState<string | null>(null)

  const apply = (event: FormEvent) => {
    event.preventDefault()
    const url = href.trim()
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      onDone()
      return
    }
    if (!isSafeUrl(url)) {
      setError('Links can only be web addresses, email (mailto:) or phone (tel:) links')
      return
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    onDone()
  }

  return (
    <form
      onSubmit={apply}
      className="flex flex-wrap items-center gap-2 border-t border-base-300 p-2"
    >
      <label className="sr-only" htmlFor="link-url">
        Link address
      </label>
      <input
        id="link-url"
        className="input input-sm min-w-0 flex-1"
        placeholder="https://"
        value={href}
        aria-invalid={error ? true : undefined}
        onChange={(event) => setHref(event.target.value)}
      />
      <button type="submit" className="btn btn-sm btn-primary">
        {href.trim() ? 'Apply link' : 'Remove link'}
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onDone}>
        Cancel
      </button>
      {error ? (
        <p role="alert" className="w-full text-xs text-error">
          {error}
        </p>
      ) : null}
    </form>
  )
}

function Toolbar({
  editor,
  extra,
  canInsertImages,
}: {
  editor: Editor
  extra: ReactNode
  canInsertImages: boolean
}) {
  const [linking, setLinking] = useState(false)
  const [pickingImage, setPickingImage] = useState(false)

  const insertImage = ({ item, altText }: PickedMedia) => {
    const image = imageForPost(item)
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'image',
        attrs: {
          src: image.url,
          alt: altText,
          ...(image.width ? { width: image.width } : {}),
          ...(image.height ? { height: image.height } : {}),
          mediaId: item.id,
        },
      })
      .run()
    setPickingImage(false)
  }
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      strike: current.isActive('strike'),
      code: current.isActive('code'),
      highlight: current.isActive('highlight'),
      subscript: current.isActive('subscript'),
      superscript: current.isActive('superscript'),
      link: current.isActive('link'),
      h2: current.isActive('heading', { level: 2 }),
      h3: current.isActive('heading', { level: 3 }),
      h4: current.isActive('heading', { level: 4 }),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      blockquote: current.isActive('blockquote'),
      codeBlock: current.isActive('codeBlock'),
      table: current.isActive('table'),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  })
  const chain = () => editor.chain().focus()

  return (
    <div className="sticky top-0 z-10 border-b border-base-300 bg-base-100">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1 p-1">
        <ToolbarButton label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()}>
          <strong>B</strong>
        </ToolbarButton>
        <ToolbarButton
          label="Italic"
          active={state.italic}
          onClick={() => chain().toggleItalic().run()}
        >
          <em>I</em>
        </ToolbarButton>
        <ToolbarButton
          label="Underline"
          active={state.underline}
          onClick={() => chain().toggleUnderline().run()}
        >
          <u>U</u>
        </ToolbarButton>
        <ToolbarButton
          label="Strikethrough"
          active={state.strike}
          onClick={() => chain().toggleStrike().run()}
        >
          <s>S</s>
        </ToolbarButton>
        <ToolbarButton
          label="Inline code"
          active={state.code}
          onClick={() => chain().toggleCode().run()}
        >
          {'</>'}
        </ToolbarButton>
        <ToolbarButton
          label="Highlight"
          active={state.highlight}
          onClick={() => chain().toggleHighlight().run()}
        >
          <mark>H</mark>
        </ToolbarButton>
        <ToolbarButton
          label="Subscript"
          active={state.subscript}
          onClick={() => chain().toggleSubscript().run()}
        >
          x<sub>2</sub>
        </ToolbarButton>
        <ToolbarButton
          label="Superscript"
          active={state.superscript}
          onClick={() => chain().toggleSuperscript().run()}
        >
          x<sup>2</sup>
        </ToolbarButton>
        <ToolbarButton label="Link" active={state.link || linking} onClick={() => setLinking(true)}>
          🔗
        </ToolbarButton>
        <span className="mx-1 h-6 border-s border-base-300" aria-hidden="true" />
        <ToolbarButton
          label="Heading 2"
          active={state.h2}
          onClick={() => chain().toggleHeading({ level: 2 }).run()}
        >
          H2
        </ToolbarButton>
        <ToolbarButton
          label="Heading 3"
          active={state.h3}
          onClick={() => chain().toggleHeading({ level: 3 }).run()}
        >
          H3
        </ToolbarButton>
        <ToolbarButton
          label="Heading 4"
          active={state.h4}
          onClick={() => chain().toggleHeading({ level: 4 }).run()}
        >
          H4
        </ToolbarButton>
        <ToolbarButton
          label="Bulleted list"
          active={state.bulletList}
          onClick={() => chain().toggleBulletList().run()}
        >
          •
        </ToolbarButton>
        <ToolbarButton
          label="Numbered list"
          active={state.orderedList}
          onClick={() => chain().toggleOrderedList().run()}
        >
          1.
        </ToolbarButton>
        <ToolbarButton
          label="Quote"
          active={state.blockquote}
          onClick={() => chain().toggleBlockquote().run()}
        >
          ❝
        </ToolbarButton>
        <ToolbarButton
          label="Code block"
          active={state.codeBlock}
          onClick={() => chain().toggleCodeBlock().run()}
        >
          {'{ }'}
        </ToolbarButton>
        {canInsertImages ? (
          <ToolbarButton label="Insert image" onClick={() => setPickingImage(true)}>
            🖼
          </ToolbarButton>
        ) : null}
        <ToolbarButton label="Divider" onClick={() => chain().setHorizontalRule().run()}>
          ―
        </ToolbarButton>
        <ToolbarButton
          label={state.table ? 'Delete table' : 'Insert table'}
          active={state.table}
          onClick={() =>
            state.table
              ? chain().deleteTable().run()
              : chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
          }
        >
          ▦
        </ToolbarButton>
        <span className="mx-1 h-6 border-s border-base-300" aria-hidden="true" />
        <ToolbarButton label="Left to right" onClick={() => chain().setTextDirection('ltr').run()}>
          LTR
        </ToolbarButton>
        <ToolbarButton label="Right to left" onClick={() => chain().setTextDirection('rtl').run()}>
          RTL
        </ToolbarButton>
        <span className="mx-1 h-6 border-s border-base-300" aria-hidden="true" />
        <ToolbarButton label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()}>
          ↶
        </ToolbarButton>
        <ToolbarButton label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()}>
          ↷
        </ToolbarButton>
        {extra}
      </div>
      {linking ? <LinkForm editor={editor} onDone={() => setLinking(false)} /> : null}
      {canInsertImages ? (
        <MediaPicker
          open={pickingImage}
          title="Insert an image"
          confirmLabel="Insert image"
          askAltText
          onClose={() => setPickingImage(false)}
          onPick={insertImage}
        />
      ) : null}
    </div>
  )
}

/**
 * The post body. It's uncontrolled: TipTap owns the document while it's open, and reports each change.
 * To show a different document, such as a restored revision, remount it with a new `key`.
 */
export function ContentEditor({
  initialContent,
  onChange,
  direction,
  editable,
  postId,
  postType,
  canInsertImages = false,
  document,
}: ContentEditorProps) {
  const editor = useEditor({
    extensions: contentExtensions('Start writing…'),
    // Our document type is TipTap's JSON, declared with stricter optional fields.
    // Blocks it has no node for go in wrapped, and come out as they were.
    content:
      initialContent.content.length > 0 ? (wrapUnknown(initialContent) as JSONContent) : null,
    editable,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'post-content min-h-96 p-4 focus:outline-none',
        'aria-label': 'Post content',
        'aria-multiline': 'true',
        role: 'textbox',
      },
    },
    onUpdate: ({ editor: current }) => onChange(unwrapUnknown(current.getJSON() as AstDoc)),
  })

  return (
    <div className="rounded-box border border-base-300 bg-base-100" dir={direction}>
      {editable ? (
        <Toolbar
          editor={editor}
          canInsertImages={canInsertImages}
          extra={
            document ? <Slot name="editor:toolbar" props={{ postId, postType, document }} /> : null
          }
        />
      ) : null}
      <EditorContent editor={editor} />
    </div>
  )
}
