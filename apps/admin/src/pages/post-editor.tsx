import type { EditorDocument, EditorSlotProps } from '@funa-cms/core-sdk/admin'
import { Slot } from '@funa-cms/core-sdk/react'
import { isDesigned } from '@funa-cms/core-sdk/render'
import {
  type Actor,
  type AstDoc,
  canEditPost,
  isSitePartSlug,
  SAVED_SECTION_TYPE,
  SITE_PART_TYPE,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useBlocker } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiRequestError, call, describeError } from '../api'
import { toDesigned } from '../builder/model'
import { PageBuilder } from '../builder/page-builder'
import { builderSite } from '../builder/site-context'
import { useTemplateSample } from '../builder/template-sample'
import { ErrorAlert } from '../components/form'
import { PageHeader } from '../components/page'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { ContentEditor } from '../editor/content-editor'
import { isLiveStatus } from '../editor/draft'
import { PreviewLinksPanel } from '../editor/preview-links'
import { PublishPanel } from '../editor/publish-panel'
import {
  AddressPanel,
  AuthorPanel,
  CommentsPanel,
  CssPanel,
  DiscussionPanel,
  ExcerptPanel,
  FeaturedImagePanel,
  LanguagePanel,
  ParentPanel,
  RevisionsPanel,
  SeoPanel,
} from '../editor/side-panels'
import { TermsPanels } from '../editor/terms-panel'
import { usePostEditor } from '../editor/use-post-editor'
import { VisualEditor } from '../editor-v2/editor'
import { EditorGuard, reporter, useFaultReports } from '../editor-v2/guard'
import { canBrowseMedia } from '../media/media'
import {
  hasCapability,
  type Me,
  meQuery,
  type Post,
  type PostTypeInfo,
  postQuery,
  postTypesQuery,
  publicSettingsQuery,
} from '../queries'
import { PART_NAMES } from '../settings/site-design'

/** Fields that belong to core, which plugins' editor panels can't set. */
const CORE_META_KEYS = new Set(['seo', 'css'])
/** The shape of a field a plugin can register on `meta`. */
const PLUGIN_META_KEY = /^[a-zA-Z][a-zA-Z0-9_]*$/

const route = getRouteApi('/authed/content/$type/edit')

export function PostEditorPage() {
  const { api } = useAdmin()
  const { type } = route.useParams()
  const { id } = route.useSearch()
  const { data: me } = useQuery(meQuery(api))
  const { data: types } = useQuery(postTypesQuery(api))
  // A post created on this screen keeps the same editor once it has an id, so nothing typed during
  // its first save is lost. Opening any other post, or a new one, starts afresh.
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [session, setSession] = useState(0)
  // Going from a post to "new" starts afresh. Only that change of address counts: just after the
  // first save, the id is known before the address shows it, and that must not reset the editor.
  const previousId = useRef(id)
  useEffect(() => {
    const before = previousId.current
    previousId.current = id
    if (before !== undefined && id === undefined) {
      setCreatedId(null)
      setSession((value) => value + 1)
    }
  }, [id])

  const loadId = id !== undefined && id !== createdId ? id : null
  const {
    data: post,
    error,
    isLoading,
  } = useQuery({
    ...postQuery(api, loadId ?? ''),
    enabled: loadId !== null,
  })

  const postType = types?.find((item) => item.slug === type)
  if (!me || !types)
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!postType) return <Missing title="Unknown content type" />
  if (loadId !== null) {
    if (isLoading)
      return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
    if (error instanceof ApiRequestError && error.status === 404)
      return <Missing title="Post not found" />
    if (error) return <ErrorAlert>{describeError(error)}</ErrorAlert>
    if (!post) return null
    if (post.type !== type) return <Missing title="Post not found" />
  }

  return (
    <EditorScreen
      key={loadId ? `post:${loadId}` : `new:${session}`}
      me={me}
      postType={postType}
      initial={loadId ? (post ?? null) : null}
      onCreated={(created) => setCreatedId(created.id)}
    />
  )
}

function Missing({ title }: { title: string }) {
  return (
    <PageHeader
      title={title}
      description="It may have been deleted, or the address is wrong."
      actions={
        <Link to="/" className="btn btn-sm">
          Back to the dashboard
        </Link>
      }
    />
  )
}

function EditorScreen({
  me,
  postType,
  initial,
  onCreated,
}: {
  me: Me
  postType: PostTypeInfo
  initial: Post | null
  onCreated: (post: Post) => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = route.useNavigate()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const actor: Actor = useMemo(() => ({ id: me.id, role: me.role }), [me.id, me.role])
  const supports = (feature: string) => (postType.supports as readonly string[]).includes(feature)

  const [current, setCurrent] = useState<Post | null>(initial)
  const canEdit = current ? canEditPost(actor, current) : hasCapability(me, 'post.create')

  const handleCreated = useCallback(
    (created: Post) => {
      onCreated(created)
      void navigate({ search: { id: created.id }, replace: true })
    },
    [navigate, onCreated],
  )
  const editor = usePostEditor({
    api,
    postType: postType.slug,
    initial,
    canEdit,
    onCreated: handleCreated,
  })
  useEffect(() => setCurrent(editor.saved), [editor.saved])

  // Leaving with unsaved changes asks first, both inside the admin and when closing the tab.
  const blocker = useBlocker({
    shouldBlockFn: ({ current: from, next }) => editor.dirty && from.pathname !== next.pathname,
    enableBeforeUnload: () => editor.dirty,
    withResolver: true,
  })

  const direction = editor.draft.direction ?? settings?.site.direction ?? 'ltr'
  // The site's header or footer: built in the builder, with the site's title and menus to hand, and
  // named by its slug rather than given an address.
  const isPart = postType.slug === SITE_PART_TYPE
  // A saved section: sections to use again, never a page of its own.
  const isSaved = postType.slug === SAVED_SECTION_TYPE
  const isPiece = isPart || isSaved
  const site = useMemo(
    () => (isPart && settings ? builderSite(settings) : null),
    [isPart, settings],
  )
  const partSlug = isPart && isSitePartSlug(editor.draft.slug) ? editor.draft.slug : null
  const template = partSlug === 'single' || partSlug === 'archive' ? partSlug : null
  const label = partSlug ? PART_NAMES[partSlug].name : postType.labels.singular
  const sample = useTemplateSample(template)
  // A page laid out in sections opens in the builder; anything else as text. Either can be switched.
  const [mode, setMode] = useState<'write' | 'design'>(() =>
    isPiece || isDesigned(editor.draft.contentAst) ? 'design' : 'write',
  )
  const design = () => {
    if (!isDesigned(editor.draft.contentAst)) {
      editor.update({ contentAst: toDesigned(editor.draft.contentAst) })
    }
    setMode('design')
  }
  // The new visual editor, for those it's switched on for, opens full screen over this page.
  const visualFlag = settings?.visualEditor
  const hasVisualEditor =
    !!visualFlag && (visualFlag.site || visualFlag.users.includes(me.id)) && !isSaved
  const [visual, setVisual] = useState(false)
  const report = useMemo(
    () => reporter((error) => api.client.api.me['editor-error'].$post({ json: error })),
    [api],
  )
  useFaultReports(report, visual, editor.saved?.id ?? null)
  // Back from it, the page builder starts afresh from what the visual editor left.
  const [visualRound, setVisualRound] = useState(0)
  const openVisual = () => {
    design()
    setVisual(true)
  }
  const onContentChange = useCallback(
    (contentAst: AstDoc) => editor.update({ contentAst }),
    [editor.update],
  )

  const ensureSaved = async () => {
    const existing = editor.getSaved()
    if (existing) return existing.id
    return (await editor.save()) ? (editor.getSaved()?.id ?? null) : null
  }

  const remove = async () => {
    if (!editor.saved) return
    await call(api.client.api.posts[':id'].$delete({ param: { id: editor.saved.id } }))
    queryClient.removeQueries({ queryKey: ['post', editor.saved.id] })
    await queryClient.invalidateQueries({ queryKey: ['posts'] })
    await navigate({
      to: '/content/$type',
      params: { type: postType.slug },
      search: {},
      ignoreBlocker: true,
    })
  }

  const savedStatus = editor.saved?.status ?? 'draft'
  const { update, draft } = editor
  // What plugins' panels and toolbar buttons can read of the post, and change of their own.
  const editorDocument: EditorDocument = useMemo(
    () => ({
      title: draft.title,
      status: savedStatus,
      contentAst: draft.contentAst,
      meta: draft.meta,
      canEdit,
      setMeta(key, value) {
        if (!PLUGIN_META_KEY.test(key) || CORE_META_KEYS.has(key)) {
          throw new Error(`"${key}" isn't a field a plugin may set`)
        }
        if (!canEdit) throw new Error('This post can’t be changed by the person editing it')
        const meta = { ...draft.meta }
        if (value === undefined) delete meta[key]
        else meta[key] = value
        update({ meta })
      },
    }),
    [draft, savedStatus, canEdit, update],
  )
  const slotProps: EditorSlotProps = {
    postId: editor.saved?.id ?? null,
    postType: postType.slug,
    document: editorDocument,
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {isPart ? (
          <Link
            to="/theme/edit"
            search={{ panel: 'parts' }}
            className="link link-hover inline-flex items-center gap-1 text-sm opacity-70"
          >
            <ArrowLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />
            Header &amp; footer
          </Link>
        ) : (
          <Link
            to="/content/$type"
            params={{ type: postType.slug }}
            search={{}}
            className="link link-hover inline-flex items-center gap-1 text-sm opacity-70"
          >
            <ArrowLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />
            All {postType.labels.plural.toLowerCase()}
          </Link>
        )}
        <h1 className="sr-only">
          {editor.saved ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`}
        </h1>
      </div>
      {isSaved ? (
        <p className="alert alert-info alert-soft text-sm">
          A saved section. Pages keeping it in sync show it as it’s saved here; pages that took a
          copy keep their own.
        </p>
      ) : null}
      {isPart ? (
        <p className="alert alert-info alert-soft block text-sm">
          {template === 'single'
            ? 'The site’s own template for blog posts, shown here with its latest post. Once published, every blog post is shown in it, unless it’s laid out in sections of its own.'
            : template === 'archive'
              ? 'The site’s own template for lists of posts: the home page’s, and every category’s, tag’s, author’s and search’s. Shown here with the latest posts.'
              : `The site’s own ${label.toLowerCase()}. Once published, every page shows it in place of the theme’s.`}{' '}
          As a draft, it changes nothing, and a preview link shows it on the site first.
        </p>
      ) : null}

      {editor.conflict ? (
        <div role="alert" className="alert alert-warning flex flex-wrap">
          <span>Someone else saved this {label.toLowerCase()} while you were editing it.</span>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm" onClick={() => void editor.takeTheirs()}>
              Load their version
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void editor.keepMine()}
            >
              Keep mine
            </button>
          </div>
        </div>
      ) : null}

      <div
        className={
          mode === 'design'
            ? 'flex flex-col gap-4'
            : 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]'
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {supports('title') ? (
            <>
              <label className="sr-only" htmlFor="post-title">
                Title
              </label>
              <textarea
                id="post-title"
                rows={1}
                dir={direction}
                className="textarea textarea-ghost w-full resize-none text-3xl font-semibold"
                placeholder="Add a title"
                maxLength={500}
                disabled={!canEdit}
                value={editor.draft.title}
                onChange={(event) =>
                  editor.update({ title: event.target.value.replace(/\n/g, ' ') })
                }
              />
            </>
          ) : null}
          <fieldset className="join self-start">
            <legend className="sr-only">How to edit the content</legend>
            <button
              type="button"
              className={`btn btn-sm join-item ${mode === 'write' ? 'btn-active' : ''}`}
              aria-pressed={mode === 'write'}
              onClick={() => setMode('write')}
            >
              Write
            </button>
            <button
              type="button"
              className={`btn btn-sm join-item ${mode === 'design' ? 'btn-active' : ''}`}
              aria-pressed={mode === 'design'}
              disabled={!canEdit && !isDesigned(editor.draft.contentAst)}
              onClick={design}
              title="Lay the page out in sections, by dragging and dropping"
            >
              Design
            </button>
          </fieldset>
          {hasVisualEditor && (canEdit || isDesigned(editor.draft.contentAst)) ? (
            <button
              type="button"
              className="btn btn-sm btn-outline self-start"
              onClick={openVisual}
              title="The new visual editor"
            >
              Open the new editor (beta)
            </button>
          ) : null}
          {visual ? (
            <EditorGuard
              report={report}
              postId={editor.saved?.id ?? null}
              onClose={() => {
                setVisual(false)
                setVisualRound((round) => round + 1)
              }}
            >
              <VisualEditor
                initialContent={editor.draft.contentAst}
                onChange={onContentChange}
                onSave={() => editor.save()}
                onClose={() => {
                  setVisual(false)
                  setVisualRound((round) => round + 1)
                }}
                saveState={editor.saveState}
                dirty={editor.dirty}
                title={editor.draft.title}
                editable={canEdit}
                direction={direction}
                language={editor.draft.locale ?? settings?.site.locale ?? 'en'}
                site={site}
                canWriteCode={hasCapability(me, 'code.manage')}
                postId={editor.saved?.id ?? null}
                live={!!editor.saved && isLiveStatus(editor.saved.status)}
                version={editor.saved?.version ?? 0}
                onRestored={editor.replaceFromServer}
              />
            </EditorGuard>
          ) : null}
          {mode === 'design' ? (
            <PageBuilder
              key={`${editor.contentKey}:design:${visualRound}`}
              initialContent={editor.draft.contentAst}
              onChange={onContentChange}
              canInsertImages={canEdit && canBrowseMedia(me)}
              direction={direction}
              editable={canEdit}
              site={site}
              allowSynced={!isSaved}
              template={template}
              sample={sample}
              canWriteCode={hasCapability(me, 'code.manage')}
            />
          ) : (
            <ContentEditor
              key={`${editor.contentKey}:write`}
              initialContent={editor.draft.contentAst}
              onChange={onContentChange}
              canInsertImages={canEdit && canBrowseMedia(me)}
              direction={direction}
              editable={canEdit}
              postId={editor.saved?.id ?? null}
              postType={postType.slug}
              document={editorDocument}
            />
          )}
        </div>

        <aside
          aria-label={`${label} settings`}
          className={
            mode === 'design'
              ? 'grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3'
              : 'flex flex-col gap-4'
          }
        >
          <PublishPanel
            editor={editor}
            actor={actor}
            canEdit={canEdit}
            noun={label.toLowerCase()}
            onDelete={remove}
          />
          {editor.saved && canEdit && editor.saved.status !== 'published' ? (
            <PreviewLinksPanel
              postId={editor.saved.id}
              noun={label.toLowerCase()}
              unsaved={editor.dirty}
            />
          ) : null}
          {isPiece ? null : <AddressPanel editor={editor} canEdit={canEdit} />}
          <TermsPanels
            postId={editor.saved?.id ?? null}
            postType={postType.slug}
            canAssign={canEdit && hasCapability(me, 'taxonomy.assign')}
            ensureSaved={ensureSaved}
          />
          {postType.hierarchical ? (
            <ParentPanel editor={editor} postType={postType.slug} canEdit={canEdit} />
          ) : null}
          {supports('featuredImage') ? (
            <FeaturedImagePanel editor={editor} canEdit={canEdit} canChoose={canBrowseMedia(me)} />
          ) : null}
          {supports('excerpt') ? <ExcerptPanel editor={editor} canEdit={canEdit} /> : null}
          {supports('comments') ? <DiscussionPanel editor={editor} canEdit={canEdit} /> : null}
          {supports('comments') && editor.saved && hasCapability(me, 'comment.moderate') ? (
            <CommentsPanel postId={editor.saved.id} />
          ) : null}
          {current && hasCapability(me, 'post.edit.any') && hasCapability(me, 'user.read') ? (
            <AuthorPanel post={current} onChanged={(post) => setCurrent(post)} />
          ) : null}
          {supports('revisions') ? (
            <RevisionsPanel
              editor={editor}
              canEdit={canEdit}
              direction={direction}
              postType={postType.slug}
            />
          ) : null}
          {isPiece ? null : <SeoPanel editor={editor} canEdit={canEdit} />}
          {isPiece ? null : (
            <CssPanel
              editor={editor}
              canEdit={canEdit}
              canWriteCode={hasCapability(me, 'code.manage')}
            />
          )}
          {isPiece ? null : <LanguagePanel editor={editor} canEdit={canEdit} />}
          <Slot name="editor:sidebar" props={slotProps}>
            {(fills) =>
              fills.map((fill) => (
                <section key={fill.key} className="card bg-base-100 shadow-sm">
                  <div className="card-body gap-3 p-4">
                    <h2 className="text-sm font-semibold">{fill.meta.title}</h2>
                    {fill.element}
                  </div>
                </section>
              ))
            }
          </Slot>
        </aside>
      </div>

      <Dialog
        open={blocker.status === 'blocked'}
        title="Leave without saving?"
        onClose={() => blocker.reset?.()}
        actions={
          <>
            <button type="button" className="btn" onClick={() => blocker.reset?.()}>
              Stay
            </button>
            <button type="button" className="btn btn-error" onClick={() => blocker.proceed?.()}>
              Leave
            </button>
          </>
        }
      >
        <p>Your latest changes haven’t been saved, and will be lost.</p>
      </Dialog>
    </div>
  )
}
