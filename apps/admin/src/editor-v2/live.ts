import { type AstDoc, astDocSchema } from '@funa-cms/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError, call } from '../api'
import { useAdmin } from '../context'

/**
 * What editing a live page needs beyond editing any other: a lock, so two people don't overwrite each
 * other, and a draft kept apart from the page, so visitors keep seeing it as published until someone
 * publishes. Both belong to the server; this is how the editor talks to it.
 */

/** How often the lock is renewed. The server frees one after a minute without. */
export const LOCK_RENEW_MS = 20_000
/** How long after the last change the draft is kept. */
export const DRAFT_MS = 2000

export interface Person {
  id: string
  name: string
}

/** Who holds the lock, from the server's refusal; null when the error isn't one. */
export function holderOf(error: unknown): Person | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'locked') return null
  const by = (error.details as { by?: Partial<Person> } | undefined)?.by
  return typeof by?.id === 'string' && typeof by.name === 'string'
    ? { id: by.id, name: by.name }
    : { id: '', name: 'Someone' }
}

/**
 * Holds the page's lock while `active`, renewing it, and lets go on leaving. When someone else has it,
 * `holder` says who and nothing is written; `take` moves it to this person.
 */
export function useEditLock(postId: string | null, active: boolean) {
  const { api } = useAdmin()
  const [holder, setHolder] = useState<Person | null>(null)
  const holding = useRef(false)

  const acquire = useCallback(
    async (take = false) => {
      if (!postId) return
      try {
        await call(
          api.client.api.posts[':id'].lock.$post({ param: { id: postId }, json: { take } }),
        )
        holding.current = true
        setHolder(null)
      } catch (error) {
        const other = holderOf(error)
        if (other) {
          holding.current = false
          setHolder(other)
        }
        // Any other failure, such as being offline, is not a lock: editing goes on and is tried again.
      }
    },
    [api, postId],
  )

  useEffect(() => {
    if (!postId || !active) return
    void acquire()
    const timer = setInterval(() => void acquire(), LOCK_RENEW_MS)
    return () => {
      clearInterval(timer)
      if (holding.current) {
        holding.current = false
        void api.client.api.posts[':id'].lock.$delete({ param: { id: postId } }).catch(() => {})
      }
    }
  }, [api, postId, active, acquire])

  return { holder, take: () => acquire(true) }
}

export interface StoredDraft {
  contentAst: AstDoc
  title: string | null
  baseVersion: number
  updatedAt: string
  updatedBy: Person | null
}

/** The draft kept for a page, read once when the editor opens. */
export function useExistingDraft(postId: string | null, active: boolean) {
  const { api } = useAdmin()
  const [draft, setDraft] = useState<StoredDraft | null>(null)
  useEffect(() => {
    if (!postId || !active) return
    let current = true
    void call(api.client.api.posts[':id'].draft.$get({ param: { id: postId } }))
      .then((result) => {
        const found = result.draft
        const doc = found ? astDocSchema.safeParse(found.contentAst) : null
        if (current && found && doc?.success) {
          setDraft({
            contentAst: doc.data as AstDoc,
            title: found.title,
            baseVersion: found.baseVersion,
            updatedAt: String(found.updatedAt),
            updatedBy: found.updatedBy,
          })
        }
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [api, postId, active])
  return { draft, clear: () => setDraft(null) }
}

export type DraftState = 'none' | 'saving' | 'saved' | 'error' | 'locked'

/** Keeps changes as the page's draft after a pause, and removes it once it's published or dropped. */
export function useDraftWriter(postId: string | null, active: boolean, version: number) {
  const { api } = useAdmin()
  const [state, setState] = useState<DraftState>('none')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const queue = useCallback(
    (doc: () => AstDoc, title: string) => {
      if (!postId || !active) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(async () => {
        setState('saving')
        try {
          await call(
            api.client.api.posts[':id'].draft.$put({
              param: { id: postId },
              json: { contentAst: doc(), title, baseVersion: version },
            }),
          )
          setState('saved')
        } catch (error) {
          setState(holderOf(error) ? 'locked' : 'error')
        }
      }, DRAFT_MS)
    },
    [api, postId, active, version],
  )

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const discard = useCallback(async () => {
    cancel()
    if (!postId) return
    await api.client.api.posts[':id'].draft.$delete({ param: { id: postId } }).catch(() => {})
    setState('none')
  }, [api, postId, cancel])

  useEffect(() => cancel, [cancel])
  return { state, queue, cancel, discard }
}
