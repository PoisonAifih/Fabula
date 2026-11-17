const MAX_BYTES = 500_000
const MAX_EDGE = 640

/** Downscale an image file to a JPEG data URL under ~500KB. */
export async function fileToPortraitDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  let w = bitmap.width
  let h = bitmap.height
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h))
  w = Math.max(1, Math.round(w * scale))
  h = Math.max(1, Math.round(h * scale))

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    throw new Error('canvas unavailable')
  }

  let quality = 0.85
  let dataUrl = ''
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = w
    canvas.height = h
    ctx.drawImage(bitmap, 0, 0, w, h)
    dataUrl = canvas.toDataURL('image/jpeg', quality)
    // data URL is ~4/3 of raw bytes
    if (dataUrl.length <= MAX_BYTES * 1.37) break
    if (quality > 0.45) quality -= 0.12
    else {
      w = Math.max(48, Math.round(w * 0.75))
      h = Math.max(48, Math.round(h * 0.75))
    }
  }
  bitmap.close()
  return dataUrl
}

export function monogram(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
