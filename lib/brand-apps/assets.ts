// Icon / splash checks for a branded app (#124). Reads the image header only
// (PNG IHDR, JPEG SOF) — pure, runs in the browser (preview) and on the server.

export interface ImageInfo { mime: 'image/png' | 'image/jpeg'; width: number; height: number; alpha: boolean }

export function readImageInfo(b: Uint8Array): ImageInfo | null {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52) {
    const width = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0
    const height = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0
    const colorType = b[25]
    // 4 = grey + alpha, 6 = RGBA; a tRNS chunk also adds transparency.
    let alpha = colorType === 4 || colorType === 6
    if (!alpha) {
      let i = 8
      while (i + 8 < b.length && i < 1 << 20) {
        const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
        const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7])
        if (type === 'tRNS') { alpha = true; break }
        if (type === 'IDAT' || type === 'IEND') break
        i += 12 + len
      }
    }
    return { mime: 'image/png', width, height, alpha }
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const marker = b[i + 1]
      const len = (b[i + 2] << 8) | b[i + 3]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: 'image/jpeg', height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], alpha: false }
      }
      i += 2 + len
    }
  }
  return null
}

export type AssetKind = 'icon' | 'splash'
export type AssetError = 'not_image' | 'not_png' | 'too_big' | 'icon_size' | 'icon_alpha' | 'splash_size' | 'not_square'

export const ASSET_RULES = {
  icon: { maxBytes: 1024 * 1024, size: 1024 },           // App Store / Play: 1024×1024 PNG, no transparency
  splash: { maxBytes: 2 * 1024 * 1024, min: 512, max: 2048 }, // centred logo on the splash colour, square PNG (transparent OK)
} as const

/** Errors for one upload (empty = OK). */
export function checkAsset(kind: AssetKind, bytes: Uint8Array): { info: ImageInfo | null; errors: AssetError[] } {
  const info = readImageInfo(bytes)
  const errors: AssetError[] = []
  if (!info) return { info, errors: ['not_image'] }
  if (info.mime !== 'image/png') errors.push('not_png')
  if (kind === 'icon') {
    if (bytes.length > ASSET_RULES.icon.maxBytes) errors.push('too_big')
    if (info.width !== ASSET_RULES.icon.size || info.height !== ASSET_RULES.icon.size) errors.push('icon_size')
    if (info.alpha) errors.push('icon_alpha')
  } else {
    if (bytes.length > ASSET_RULES.splash.maxBytes) errors.push('too_big')
    if (info.width !== info.height) errors.push('not_square')
    if (info.width < ASSET_RULES.splash.min || info.width > ASSET_RULES.splash.max) errors.push('splash_size')
  }
  return { info, errors }
}
