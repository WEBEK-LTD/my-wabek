// One directional run of text on a pdf-lib page, placed as the font says.
//
// pdf-lib writes the glyphs one after another by their plain widths and drops
// the offsets of the layout. The Arabic font draws the dots of a letter as marks
// of their own that are moved onto the letter by those offsets: without them
// the dots of ش ي ض ق ف land beside it. Here every glyph gets its place.
import {
  PDFHexString, beginText, endText, setFillingColor, setFontAndSize, setTextMatrix, showText,
  type PDFFont, type PDFName, type PDFPage, type RGB,
} from 'pdf-lib'

interface GlyphPosition { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }
interface Layout { glyphs: Array<{ advanceWidth: number }>; positions: GlyphPosition[] }
interface Embedded { font: { unitsPerEm: number; layout(text: string, features?: unknown): Layout }; fontFeatures?: unknown }

const embedded = (font: PDFFont) => (font as unknown as { embedder: Embedded }).embedder

function layout(font: PDFFont, text: string): Layout & { unit: number } {
  const e = embedded(font)
  const { glyphs, positions } = e.font.layout(text, e.fontFeatures)
  return { glyphs, positions, unit: 1 / e.font.unitsPerEm }
}

export function runWidth(font: PDFFont, text: string, size: number): number {
  const { positions, unit } = layout(font, text)
  return positions.reduce((w, p) => w + p.xAdvance, 0) * unit * size
}

const fontKeys = new WeakMap<PDFPage, Map<PDFFont, PDFName>>()

function fontKey(page: PDFPage, font: PDFFont): PDFName {
  let keys = fontKeys.get(page)
  if (!keys) fontKeys.set(page, keys = new Map())
  let key = keys.get(font)
  if (!key) keys.set(font, key = page.node.newFontDictionary(font.name, font.ref))
  return key
}

/** Draws the run with its left edge at x; returns its width. */
export function drawRun(page: PDFPage, font: PDFFont, text: string, o: { x: number; y: number; size: number; color: RGB }): number {
  const { glyphs, positions, unit } = layout(font, text)
  const hex = font.encodeText(text).asString() // four digits for each glyph, in the order of the layout
  const scale = unit * o.size
  const ops = [beginText(), setFillingColor(o.color), setFontAndSize(fontKey(page, font), o.size)]
  let pen = 0, rise = 0
  // Glyphs that simply follow each other are shown together.
  let part = '', partX = 0, partY = 0, natural = 0
  const flush = () => {
    if (part) ops.push(setTextMatrix(1, 0, 0, 1, o.x + partX * scale, o.y + partY * scale), showText(PDFHexString.of(part)))
    part = ''
  }
  positions.forEach((p, i) => {
    const x = pen + p.xOffset, y = rise + p.yOffset
    if (!part || Math.abs(x - natural) > 0.5 || y !== partY) { flush(); partX = x; partY = y }
    part += hex.slice(i * 4, i * 4 + 4)
    natural = x + glyphs[i].advanceWidth
    pen += p.xAdvance
    rise += p.yAdvance
  })
  flush()
  page.pushOperators(...ops, endText())
  return pen * scale
}
