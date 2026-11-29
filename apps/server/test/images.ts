import sharp from 'sharp'

/** A real PNG, for tests that need the server to measure and resize an upload. */
export async function testPng(
  width: number,
  height: number,
  background = '#3a7',
): Promise<Uint8Array<ArrayBuffer>> {
  const buffer = await sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer()
  return new Uint8Array(buffer)
}
