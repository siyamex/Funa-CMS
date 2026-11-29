import type { MediaKind } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery } from '../queries'
import { MediaGrid, UploadZone } from './components'
import { type MediaItem, useMediaList } from './media'

export interface PickedMedia {
  item: MediaItem
  /** The alt text to use in this spot, which may differ from the library's. */
  altText: string
}

interface MediaPickerProps {
  open: boolean
  title: string
  /** The button that confirms the choice, such as "Insert image". */
  confirmLabel: string
  kind?: MediaKind
  /** Asks for alt text before confirming, as inserting into a post does. */
  askAltText?: boolean
  onClose: () => void
  onPick: (picked: PickedMedia) => void
}

/** The library in a dialog, for choosing a file, with an upload box for adding one on the spot. */
export function MediaPicker({
  open,
  title,
  confirmLabel,
  kind = 'image',
  askAltText = false,
  onClose,
  onPick,
}: MediaPickerProps) {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const searchId = useId()
  const altId = useId()
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [chosen, setChosen] = useState<MediaItem | null>(null)
  const [altText, setAltText] = useState('')
  const list = useMediaList(api, open ? me : undefined, { kind, search: term || undefined })
  const items = list.data?.pages.flatMap((page) => page.items) ?? []

  useEffect(() => {
    if (!open) {
      setChosen(null)
      setAltText('')
    }
  }, [open])

  const choose = (item: MediaItem) => {
    setChosen(item)
    setAltText(item.altText ?? '')
  }

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    setTerm(search.trim())
  }

  return (
    <Dialog
      open={open}
      wide
      title={title}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!chosen}
            onClick={() => chosen && onPick({ item: chosen, altText: altText.trim() })}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {me && hasCapability(me, 'media.upload') ? (
          <UploadZone
            {...(kind === 'image' ? { accept: 'image/*' } : {})}
            onUploaded={(item) => choose(item)}
          />
        ) : null}
        <search>
          <form onSubmit={submitSearch} className="flex gap-2">
            <label htmlFor={searchId} className="sr-only">
              Search the library
            </label>
            <input
              id={searchId}
              type="search"
              className="input input-sm flex-1"
              placeholder="Search by name or alt text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Search
            </button>
          </form>
        </search>
        {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
        <div className="max-h-[50vh] overflow-y-auto">
          {list.isLoading ? (
            <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
          ) : items.length === 0 ? (
            <p className="text-sm opacity-70">
              {term ? 'Nothing matches.' : 'The library is empty.'}
            </p>
          ) : (
            <MediaGrid items={items} selectedId={chosen?.id ?? null} onOpen={choose} />
          )}
          {list.hasNextPage ? (
            <button
              type="button"
              className="btn btn-sm mt-2"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Load more
            </button>
          ) : null}
        </div>
        {chosen && askAltText ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={altId} className="text-sm font-medium">
              Alt text for this image
            </label>
            <input
              id={altId}
              className="input input-sm w-full"
              maxLength={1000}
              value={altText}
              onChange={(event) => setAltText(event.target.value)}
            />
            <p className="text-xs opacity-70">Leave empty if the image is only decoration.</p>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
