import { useQueryClient } from '@tanstack/react-query'
import { type DragEvent, useId, useRef, useState } from 'react'
import { describeError } from '../api'
import { useAdmin } from '../context'
import { type MediaItem, thumbnailOf, uploadMedia } from './media'

interface UploadRow {
  key: string
  name: string
  state: 'uploading' | 'done' | 'failed'
  message?: string
}

/**
 * Takes files from a button or a drop, and uploads them one at a time, so a dozen photos don't compete
 * for the connection or the server's memory. Each file reports its own result.
 */
export function UploadZone({
  accept,
  onUploaded,
}: {
  /** Narrows the file chooser, such as to images in the picker. The server checks every file anyway. */
  accept?: string
  onUploaded?: (item: MediaItem) => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<UploadRow[]>([])
  const [dragging, setDragging] = useState(false)

  const setRow = (key: string, changes: Partial<UploadRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...changes } : row)))

  const uploadAll = async (files: File[]) => {
    const queued = files.map((file, index) => ({
      file,
      row: {
        key: `${Date.now()}-${index}-${file.name}`,
        name: file.name,
        state: 'uploading' as const,
      },
    }))
    setRows((current) => [...queued.map((entry) => entry.row), ...current].slice(0, 20))
    for (const { file, row } of queued) {
      try {
        const item = await uploadMedia(api, file)
        setRow(row.key, { state: 'done' })
        onUploaded?.(item)
      } catch (failure) {
        setRow(row.key, { state: 'failed', message: describeError(failure) })
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['media-list'] })
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) void uploadAll(files)
  }

  return (
    <div className="flex flex-col gap-2">
      <section
        aria-label="Upload files"
        className={`flex flex-col items-center gap-2 rounded-box border-2 border-dashed p-6 text-center ${
          dragging ? 'border-primary bg-primary/5' : 'border-base-300'
        }`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p className="text-sm opacity-70">Drop files here, or</p>
        <label htmlFor={inputId} className="btn btn-sm btn-primary">
          Choose files
        </label>
        <input
          ref={input}
          id={inputId}
          type="file"
          multiple
          className="sr-only"
          aria-label="Choose files to upload"
          {...(accept ? { accept } : {})}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            // Cleared, so choosing the same file again still uploads it.
            event.target.value = ''
            if (files.length > 0) void uploadAll(files)
          }}
        />
      </section>
      {rows.length > 0 ? (
        <ul aria-label="Uploads" aria-live="polite" className="flex flex-col gap-1 text-sm">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-2">
              <span className="truncate">{row.name}</span>
              <span
                className={
                  row.state === 'failed'
                    ? 'text-error'
                    : row.state === 'done'
                      ? 'text-success'
                      : 'opacity-70'
                }
              >
                {row.state === 'uploading'
                  ? 'Uploading…'
                  : row.state === 'done'
                    ? 'Uploaded'
                    : row.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** A square tile for one item: a thumbnail for images, the file type for everything else. */
function Tile({ item }: { item: MediaItem }) {
  if (item.kind === 'image') {
    const thumbnail = thumbnailOf(item)
    return (
      <img
        src={thumbnail.url}
        alt={item.altText ?? ''}
        loading="lazy"
        className="aspect-square w-full rounded-box bg-base-200 object-cover"
      />
    )
  }
  const extension = item.filename.includes('.')
    ? item.filename.split('.').pop()?.toUpperCase()
    : null
  return (
    <div className="flex aspect-square w-full flex-col items-center justify-center rounded-box bg-base-200 p-2">
      <span className="text-lg font-semibold opacity-70">{extension ?? item.kind}</span>
    </div>
  )
}

export function MediaGrid({
  items,
  selectedId,
  onOpen,
}: {
  items: MediaItem[]
  selectedId?: string | null
  onOpen: (item: MediaItem) => void
}) {
  return (
    <ul
      aria-label="Media"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
    >
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            className={`flex w-full flex-col gap-1 rounded-box p-1 text-start ${
              selectedId === item.id ? 'ring-2 ring-primary' : ''
            }`}
            aria-pressed={selectedId === undefined ? undefined : selectedId === item.id}
            aria-label={item.filename}
            onClick={() => onOpen(item)}
          >
            <Tile item={item} />
            <span className="truncate text-xs opacity-80">{item.filename}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
