// Personalised video overlay render with ffmpeg (drawtext, HarfBuzz/FriBidi
// shaping for Arabic). Output: H.264/AAC MP4, ≤ 720 px wide, fast-start, sized
// for WhatsApp (16 MB) when the source allows.
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { tmpdir, setPriority } from 'node:os'
import { join } from 'node:path'

export const FONTS = {
  // Ubuntu packages fonts-noto-core / fonts-dejavu-core (see the Dockerfile). Overridable with env.
  latin: process.env.FONT_LATIN || '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  arabic: process.env.FONT_ARABIC || '/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf',
  fallback: process.env.FONT_FALLBACK || '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
}

const RTL_RE = /[֐-ࣿיִ-﷿ﹰ-﻿]/
const HEX = /^#[0-9a-fA-F]{6}$/

/** Longest texts, with the customer's name and offer filled in (the app sends at most this). */
const MAX_TEXT = 240

/** About how wide a character of the bold fonts is, in font sizes (a little too wide rather than too narrow). */
const charWidth = c => /[\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\uFE0F]/.test(c) ? 0
  : /[ .,:;!|'ijlI\u0627\u0622\u0623\u0625\u060C]/.test(c) ? 0.34 : /[mwMW%@\u0633\u0634\u0635\u0636\u066A]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.74 : /[\u2E80-\uFFEF]/.test(c) && !RTL_RE.test(c) ? 1 : 0.62
const textWidth = t => Array.from(t).reduce((n, c) => n + charWidth(c), 0)

/** Breaks a text into lines that fit `width` pixels at `size`; the size shrinks when one word alone is wider, or when there are more than `maxLines`. */
export function wrapText(text, size, width, maxLines = 4) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  if (!words.length) return { lines: [], size }
  for (let s = size; ; s = Math.max(12, Math.floor(s * 0.9))) {
    const room = width / s
    const lines = []
    for (const w of words) {
      const last = lines[lines.length - 1]
      if (last !== undefined && textWidth(`${last} ${w}`) <= room) lines[lines.length - 1] = `${last} ${w}`
      else lines.push(w)
    }
    if (s <= 12 || (lines.length <= maxLines && lines.every(l => textWidth(l) <= room))) return { lines, size: s }
  }
}

const videoWidth = source => Math.max(240, Math.min(720, source || 720))
/** Height of a line in font sizes (the fonts' own metrics). */
const lineHeight = font => (font === FONTS.arabic ? 2.11 : font === FONTS.fallback ? 1.17 : 1.37)
/** The Arabic font leaves a lot of room between lines. */
const tighter = (size, font) => (font === FONTS.arabic ? Math.round(size * 0.6) : 0)

/** Font sizes of the two texts on the finished video (`size` is meant for a video 1080 pixels wide). */
export function fontSizes(o, sourceWidth) {
  const head = Math.round(Math.max(18, Math.min(140, Number(o.size) || 64)) * videoWidth(sourceWidth) / 1080)
  return { head, sub: Math.round(head * 0.6) }
}

/** ffmpeg -vf value for the overlay (pure; text comes from files so nothing needs escaping). */
export function overlayFilter(o, p) {
  const width = videoWidth(p.width)
  const { head, sub } = { ...fontSizes(o, p.width), ...p.sizes }
  const [headLines, subLines] = p.lines || [1, 1]
  const color = HEX.test(o.color || '') ? `0x${o.color.slice(1)}` : 'white'
  const start = Math.max(0, Number(o.start) || 0)
  const end = Number(o.end) > start ? Number(o.end) : 0
  const enable = end ? `between(t\\,${start}\\,${end})` : `gte(t\\,${start})`
  const box = o.box !== false ? `:box=1:boxcolor=black@0.45:boxborderw=${Math.round(head * 0.35)}` : ':shadowcolor=black@0.7:shadowx=2:shadowy=2'
  const gap = Math.round(head * 0.5)
  const height = (size, lines, font) => Math.round(lines === 1 ? size : lines * size * lineHeight(font) - (lines - 1) * tighter(size, font))
  const headHeight = height(head, headLines, p.headFont)
  const total = headHeight + (p.hasSub ? gap + height(sub, subLines, p.subFont) : 0)
  // Several lines: centred under each other in one box.
  const multi = (lines, size, font) => (lines > 1 ? `:text_align=C:line_spacing=${0 - tighter(size, font)}` : '')
  const top = o.position === 'top' ? `h*0.08` : o.position === 'center' ? `(h-${total})/2` : `h*0.86-${total}`
  const parts = [`scale=${width}:-2`]
  parts.push(`drawtext=fontfile='${p.headFont}':textfile='${p.headFile}':expansion=none:fontsize=${head}:fontcolor=${color}${multi(headLines, head, p.headFont)}:x=(w-text_w)/2:y=${top}${box}:enable='${enable}'`)
  if (p.hasSub) parts.push(`drawtext=fontfile='${p.subFont}':textfile='${p.subFile}':expansion=none:fontsize=${sub}:fontcolor=${color}${multi(subLines, sub, p.subFont)}:x=(w-text_w)/2:y=${top}+${headHeight + gap}${box}:enable='${enable}'`)
  return parts.join(',')
}

/** RTL lines are wrapped in RLE…PDF so drawtext (LTR base direction) lays them out right-to-left, mixed Latin words included. */
export const bidiText = text => (RTL_RE.test(text) ? `\u202B${text}\u202C` : text)

// Glyphs Noto Sans Arabic has: Arabic, digits, space and . , ! : - (no Latin letters).
const ARABIC_FONT_OK = /^[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF\u200F\u200E\u202B\u202C0-9 .,!:\-]*$/

/** Arabic-only lines use Arabic punctuation forms (٪ ؟ ؛) so one font draws everything. */
export const arabicPunctuation = text => (RTL_RE.test(text) ? text.replace(/%/g, '٪').replace(/\?/g, '؟').replace(/;/g, '؛') : text)

/** Latin → Noto Sans; Arabic only → Noto Sans Arabic; mixed scripts → DejaVu Sans (covers both). */
export const fontFor = (text, exists = () => true) => {
  const f = !RTL_RE.test(text) ? FONTS.latin : ARABIC_FONT_OK.test(text) ? FONTS.arabic : FONTS.fallback
  return exists(f) ? f : FONTS.fallback
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    // Calls on the same machine come first: their audio must not wait for a video.
    try { if (p.pid) setPriority(p.pid, 10) } catch { /* not allowed here */ }
    let out = '', err = ''
    p.stdout.on('data', d => { out += d })
    p.stderr.on('data', d => { err = (err + d).slice(-4000) })
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('ffmpeg timeout')) }, timeoutMs)
    p.on('close', code => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-400)}`)) })
    p.on('error', e => { clearTimeout(t); reject(e) })
  })
}

async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], 30000)
  const j = JSON.parse(out)
  return { width: Number(j.streams?.[0]?.width) || 720, height: Number(j.streams?.[0]?.height) || 1280, duration: Number(j.format?.duration) || 30 }
}

/** Video bitrate that keeps the file under ~15 MB for WhatsApp (bounded 400 k – 2.5 M). */
export function targetBitrate(durationSec) {
  const bits = 15 * 1024 * 1024 * 8 * 0.92 - 96000 * durationSec
  return Math.max(400_000, Math.min(2_500_000, Math.floor(bits / Math.max(1, durationSec))))
}

/** Downloads the source, renders the overlay, returns the output file path (caller removes `dir`). */
export async function renderOverlay(job, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'vv-'))
  try { return await renderIn(dir, job, options) } catch (e) { await cleanup(dir); throw e }
}

async function renderIn(dir, job, { fetchImpl = fetch, fontExists } = {}) {
  const src = join(dir, 'in.mp4'), out = join(dir, 'out.mp4')
  const r = await fetchImpl(job.sourceUrl, { signal: AbortSignal.timeout(120000) })
  if (!r.ok || !r.body) throw new Error(`source download ${r.status}`)
  await pipeline(Readable.fromWeb(r.body), createWriteStream(src))
  const info = await probe(src)
  const headFile = join(dir, 'h.txt'), subFile = join(dir, 's.txt')
  const headline = arabicPunctuation(String(job.overlay?.headline || '').slice(0, MAX_TEXT))
  const subline = arabicPunctuation(String(job.overlay?.subline || '').slice(0, MAX_TEXT))
  // 88 % of the width: the box has a border too.
  const room = videoWidth(info.width) * 0.88
  const sizes = fontSizes(job.overlay || {}, info.width)
  const head = wrapText(headline, sizes.head, room), sub = wrapText(subline, sizes.sub, room)
  const textFile = w => w.lines.map(bidiText).join('\n') || ' '
  await writeFile(headFile, textFile(head))
  await writeFile(subFile, textFile(sub))
  const exists = fontExists || (() => true)
  const vf = overlayFilter(job.overlay || {}, {
    width: info.width, sizes: { head: head.size, sub: sub.size }, lines: [head.lines.length || 1, sub.lines.length || 1], hasSub: !!subline, headFile, subFile, headFont: fontFor(headline, exists), subFont: fontFor(subline, exists),
  })
  const rate = targetBitrate(info.duration)
  await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(rate), '-maxrate', String(Math.round(rate * 1.2)), '-bufsize', String(rate * 2),
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], 15 * 60 * 1000)
  const size = (await stat(out)).size
  return { dir, out, size, duration: info.duration }
}

/** PUT the result to the Supabase signed upload URL. verify: signed upload accepts a raw body + content-type. */
export async function uploadResult(uploadUrl, file, fetchImpl = fetch) {
  const body = await readFile(file)
  const r = await fetchImpl(uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'x-upsert': 'true' }, body, signal: AbortSignal.timeout(180000) })
  if (!r.ok) throw new Error(`upload ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`)
}

export async function cleanup(dir) { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
