import { newId, type PostStatus } from '@funa-cms/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type AdminApi, ApiRequestError, call, describeError } from '../api'
import type { Post } from '../queries'
import {
  changedFields,
  DRAFT_FIELDS,
  type DraftFields,
  draftOf,
  emptyDraft,
  hasContent,
  isLiveStatus,
  sameValue,
  slugFromTitle,
} from './draft'

/** Long enough not to save on every pause for thought, short enough that little is ever lost. */
export const AUTOSAVE_DELAY_MS = 2000

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

export interface SaveError {
  message: string
  /** The field the server objected to, when there is one. */
  field?: 'slug'
}

export interface SaveIntent {
  status?: PostStatus
  publishedAt?: string | null
}

/** The server trims titles, so a trailing space mustn't count as an unsaved change forever. */
const normalized = (draft: DraftFields): DraftFields => ({ ...draft, title: draft.title.trim() })

export interface PostEditorOptions {
  api: AdminApi
  postType: string
  /** Null for a post that hasn't been saved yet. */
  initial: Post | null
  /** Whether this user may change the post. Saving is off otherwise. */
  canEdit: boolean
  onCreated?: (post: Post) => void
}

/**
 * The editor's copy of a post, and saving it. The server is the judge of every save: it checks the
 * version, permissions, filters and slug, and its answer becomes the new baseline.
 *
 * Text typed while a save is in flight is never lost. Only fields left untouched since the save was sent
 * take the server's value from its answer, such as a plugin's correction.
 */
export function usePostEditor({ api, postType, initial, canEdit, onCreated }: PostEditorOptions) {
  const [seed] = useState(() => newId())
  const [saved, setSaved] = useState<Post | null>(initial)
  const [draft, setDraftState] = useState<DraftFields>(() =>
    initial ? draftOf(initial) : emptyDraft(),
  )
  const [baseline, setBaseline] = useState<DraftFields>(() =>
    initial ? draftOf(initial) : emptyDraft(),
  )
  // New posts take their address from the title until someone edits it by hand.
  const [autoSlug, setAutoSlug] = useState(initial === null)
  const [contentKey, setContentKey] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [error, setError] = useState<SaveError | null>(null)
  const [conflict, setConflict] = useState(false)

  const draftRef = useRef(draft)
  const savedRef = useRef(saved)
  const baselineRef = useRef(baseline)
  const conflictRef = useRef(false)
  const inflight = useRef<Promise<boolean> | null>(null)
  draftRef.current = draft

  const setDraft = useCallback((update: (current: DraftFields) => DraftFields) => {
    setDraftState((current) => {
      const next = update(current)
      draftRef.current = next
      return next
    })
  }, [])

  const update = useCallback(
    (changes: Partial<DraftFields>) =>
      setDraft((current) => {
        const next = { ...current, ...changes }
        if (autoSlug && changes.title !== undefined) next.slug = slugFromTitle(next.title, seed)
        return next
      }),
    [autoSlug, seed, setDraft],
  )

  const setSlug = useCallback(
    (slug: string) => {
      setAutoSlug(false)
      setDraft((current) => ({ ...current, slug }))
    },
    [setDraft],
  )

  /** Takes the server's post wholesale, such as after a restore or choosing their side of a conflict. */
  const replaceFromServer = useCallback(
    (post: Post) => {
      savedRef.current = post
      setSaved(post)
      const fresh = draftOf(post)
      baselineRef.current = fresh
      setBaseline(fresh)
      setDraft(() => fresh)
      setContentKey((key) => key + 1)
    },
    [setDraft],
  )

  const runSave = useCallback(
    async (intent: SaveIntent): Promise<boolean> => {
      const snapshot = normalized(draftRef.current)
      const current = savedRef.current
      setSaveState('saving')
      setError(null)
      try {
        let result: Post
        if (!current) {
          result = await call(
            api.client.api.posts.$post({
              json: {
                type: postType,
                ...snapshot,
                slug: snapshot.slug || slugFromTitle(snapshot.title, seed),
                status: intent.status ?? 'draft',
                publishedAt: intent.publishedAt ?? null,
              },
            }),
          )
        } else {
          const changes = changedFields(baselineRef.current, snapshot)
          if (Object.keys(changes).length === 0 && intent.status === undefined) {
            setSaveState('saved')
            return true
          }
          result = await call(
            api.client.api.posts[':id'].$patch({
              param: { id: current.id },
              json: { version: current.version, ...changes, ...intent },
            }),
          )
        }

        savedRef.current = result
        setSaved(result)
        const serverDraft = draftOf(result)
        baselineRef.current = serverDraft
        setBaseline(serverDraft)
        let contentReplaced = false
        setDraft((latest) => {
          const next = { ...latest }
          const latestNormalized = normalized(latest)
          for (const field of DRAFT_FIELDS) {
            const untouched = sameValue(latestNormalized[field], snapshot[field])
            if (untouched && !sameValue(serverDraft[field], snapshot[field])) {
              ;(next as Record<string, unknown>)[field] = serverDraft[field]
              if (field === 'contentAst') contentReplaced = true
            }
          }
          return next
        })
        if (contentReplaced) setContentKey((key) => key + 1)
        if (!current) setAutoSlug(false)
        setSaveState('saved')
        if (!current) onCreated?.(result)
        return true
      } catch (failure) {
        if (failure instanceof ApiRequestError && failure.code === 'version_conflict') {
          conflictRef.current = true
          setConflict(true)
        } else {
          const field =
            failure instanceof ApiRequestError && failure.code === 'slug_taken' ? 'slug' : undefined
          setError({ message: describeError(failure), ...(field ? { field } : {}) })
        }
        setSaveState('error')
        return false
      }
    },
    [api, postType, seed, setDraft, onCreated],
  )

  /** Saves now, after any save already running. Resolves to whether this one succeeded. */
  const save = useCallback(
    async (intent: SaveIntent = {}): Promise<boolean> => {
      while (inflight.current) await inflight.current
      if (conflictRef.current || !canEdit) return false
      const run = runSave(intent)
      inflight.current = run
      try {
        return await run
      } finally {
        inflight.current = null
      }
    },
    [runSave, canEdit],
  )

  /** Their version wins: whatever was unsaved here is dropped. */
  const takeTheirs = useCallback(async () => {
    const id = savedRef.current?.id
    if (!id) return
    const latest = await call(api.client.api.posts[':id'].$get({ param: { id } }))
    conflictRef.current = false
    setConflict(false)
    setError(null)
    setSaveState('idle')
    replaceFromServer(latest)
  }, [api, replaceFromServer])

  /** This version wins: it's saved on top of theirs, which stays in the history. */
  const keepMine = useCallback(async () => {
    const id = savedRef.current?.id
    if (!id) return false
    const latest = await call(api.client.api.posts[':id'].$get({ param: { id } }))
    savedRef.current = latest
    setSaved(latest)
    const theirs = draftOf(latest)
    baselineRef.current = theirs
    setBaseline(theirs)
    conflictRef.current = false
    setConflict(false)
    return save()
  }, [api, save])

  const dirty = !DRAFT_FIELDS.every((field) =>
    sameValue(normalized(draft)[field], normalized(baseline)[field]),
  )
  const status = saved?.status ?? 'draft'

  // Drafts and posts awaiting review save themselves. Live posts wait for "Update", because visitors
  // would otherwise see every half-finished sentence.
  useEffect(() => {
    if (!dirty || conflict || !canEdit || saveState === 'saving') return
    if (isLiveStatus(status) || status === 'archived') return
    if (!savedRef.current && !hasContent(draft)) return
    const timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft, dirty, conflict, canEdit, status, saveState, save])

  return {
    saved,
    /** The latest saved post, current even inside a callback that started before the save. */
    getSaved: () => savedRef.current,
    draft,
    update,
    setSlug,
    autoSlug,
    contentKey,
    dirty,
    saveState,
    error,
    conflict,
    save,
    takeTheirs,
    keepMine,
    replaceFromServer,
  }
}

export type PostEditorState = ReturnType<typeof usePostEditor>
