/**
 * The original of one of the old site's resized or edited copies of an image: `photo.jpg` for
 * `photo-1024x683.jpg`, `photo-scaled.jpg`, `photo-rotated.jpg` or `photo-e1588888888888.jpg`.
 * Anything else comes back as it was.
 */
export function withoutSizeSuffix(path: string): string {
  let current = path
  for (;;) {
    const next = current.replace(/-(?:\d+x\d+|scaled|rotated|e\d{13})(?=\.[A-Za-z0-9]+$)/, '')
    if (next === current) return current
    current = next
  }
}
