// Carries one image from the page showing it to the page that will scan it.
// Kept in memory only, so pictures never end up in the address or on disk.
let pending: { name: string; dataUrl: string } | null = null

export function handOff(image: { name: string; dataUrl: string }): void {
  pending = image
}

export function takeHandoff(): { name: string; dataUrl: string } | null {
  const image = pending
  pending = null
  return image
}
