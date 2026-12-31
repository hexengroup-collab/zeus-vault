/** Reads an image file, downscales to `maxDim`, returns a JPEG/PNG data URL under ~`quality`. */
export function fileToDataUrl(file: File, maxDim: number, quality = 0.85): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.addEventListener('load', () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('Canvas unavailable'))
      ctx.fillStyle = '#0D0F12'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
      const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
      resolve(canvas.toDataURL(mime, quality))
    })
    img.addEventListener('error', () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read the image file.'))
    })
    img.src = url
  })
}

/** Crops the center square region as a circle-ready avatar at `size`px. */
export function cropSquareDataUrl(img: HTMLImageElement, size: number): string {
  const side = Math.min(img.width, img.height)
  const sx = (img.width - side) / 2
  const sy = (img.height - side) / 2
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export async function decodeQr(imageSrc: string): Promise<string | null> {
  const { default: jsQR } = await import('jsqr')
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.addEventListener('load', () => resolve())
    img.addEventListener('error', () => reject(new Error('Image failed to load')))
    img.src = imageSrc
  })
  // Fast pass first, then finer detail for small codes on large scans.
  const long = Math.max(img.naturalWidth, img.naturalHeight)
  const sizes = [...new Set([1200, 2400].map((s) => Math.min(s, long)))]
  for (const size of sizes) {
    const canvas = document.createElement('canvas')
    const scale = size / long
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const code = jsQR(data.data, data.width, data.height)
    if (code?.data) return code.data
  }
  return null
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result)))
    reader.addEventListener('error', () => reject(new Error('Could not read the file.')))
    reader.readAsDataURL(file)
  })
}

export function dataUrlToFile(name: string, dataUrl: string): File {
  const [head, body] = dataUrl.split(',')
  const bytes = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0))
  return new File([bytes], name, { type: /^data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg' })
}
