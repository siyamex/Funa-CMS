import { canDeleteMedia, canEditMedia } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Dialog, formatDate } from '../components/ui'
import { useAdmin } from '../context'
import { meQuery } from '../queries'
import { actorOf, formatBytes, type MediaItem, thumbnailOf } from './media'

/** One item's details: alt text and caption to edit, its address to copy, and deletion. */
export function MediaDetails({ item, onClose }: { item: MediaItem | null; onClose: () => void }) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(meQuery(api))
  const altId = useId()
  const captionId = useId()
  const [altText, setAltText] = useState('')
  const [caption, setCaption] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    setAltText(item?.altText ?? '')
    setCaption(item?.caption ?? '')
    setError(null)
    setSaved(false)
    setConfirming(false)
  }, [item])

  if (!item || !me) return null

  const target = { uploadedBy: item.uploadedBy ?? '' }
  const editable = canEditMedia(actorOf(me), target)
  const deletable = canDeleteMedia(actorOf(me), target)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call(
        api.client.api.media[':id'].$patch({
          param: { id: item.id },
          json: { altText: altText.trim() || null, caption: caption.trim() || null },
        }),
      )
      setSaved(true)
      await queryClient.invalidateQueries({ queryKey: ['media-list'] })
      await queryClient.invalidateQueries({ queryKey: ['media', item.id] })
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await call(api.client.api.media[':id'].$delete({ param: { id: item.id } }))
      await queryClient.invalidateQueries({ queryKey: ['media-list'] })
      queryClient.removeQueries({ queryKey: ['media', item.id] })
      onClose()
    } catch (failure) {
      setError(describeError(failure))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  const preview = item.kind === 'image' ? thumbnailOf(item, 1280) : null

  return (
    <Dialog
      open
      wide
      title={item.filename}
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          {preview ? (
            <img
              src={preview.url}
              alt={item.altText ?? ''}
              className="max-h-96 rounded-box object-contain"
            />
          ) : item.kind === 'video' ? (
            // biome-ignore lint/a11y/useMediaCaption: uploads don't come with caption tracks yet.
            <video src={item.url} controls className="w-full rounded-box" />
          ) : item.kind === 'audio' ? (
            // biome-ignore lint/a11y/useMediaCaption: uploads don't come with caption tracks yet.
            <audio src={item.url} controls className="w-full" />
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="opacity-70">Type</dt>
            <dd>{item.mimeType}</dd>
            <dt className="opacity-70">Size</dt>
            <dd>{formatBytes(item.size)}</dd>
            {item.width && item.height ? (
              <>
                <dt className="opacity-70">Dimensions</dt>
                <dd>
                  {item.width} × {item.height}
                </dd>
              </>
            ) : null}
            <dt className="opacity-70">Uploaded</dt>
            <dd>{formatDate(item.createdAt)}</dd>
            <dt className="opacity-70">Address</dt>
            <dd className="break-all">
              <a href={item.url} target="_blank" rel="noopener" className="link">
                {item.url}
              </a>
            </dd>
          </dl>
        </div>

        <form onSubmit={save} className="flex flex-col gap-3">
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
          <label htmlFor={altId} className="text-sm font-medium">
            Alt text
          </label>
          <textarea
            id={altId}
            className="textarea w-full"
            rows={2}
            maxLength={1000}
            disabled={!editable}
            value={altText}
            onChange={(event) => {
              setAltText(event.target.value)
              setSaved(false)
            }}
          />
          <p className="text-xs opacity-70">
            Describes the image for people who can’t see it. Leave empty if it’s only decoration.
          </p>
          <label htmlFor={captionId} className="text-sm font-medium">
            Caption
          </label>
          <textarea
            id={captionId}
            className="textarea w-full"
            rows={2}
            maxLength={5000}
            disabled={!editable}
            value={caption}
            onChange={(event) => {
              setCaption(event.target.value)
              setSaved(false)
            }}
          />
          {editable ? (
            <div className="flex items-center gap-2">
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                Save
              </button>
              {saved ? (
                <span role="status" className="text-sm text-success">
                  Saved
                </span>
              ) : null}
            </div>
          ) : (
            <p className="text-sm opacity-70">Only its uploader or an editor can change this.</p>
          )}

          {deletable ? (
            confirming ? (
              <div role="alert" className="alert alert-warning flex flex-col items-start gap-2">
                <span>
                  Delete this file for good? Posts showing it lose it, including as their featured
                  image.
                </span>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-sm" onClick={() => setConfirming(false)}>
                    Keep it
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-error"
                    disabled={busy}
                    onClick={remove}
                  >
                    Delete permanently
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm self-start text-error"
                onClick={() => setConfirming(true)}
              >
                Delete
              </button>
            )
          ) : null}
        </form>
      </div>
    </Dialog>
  )
}
