// Stroke icons (24×24) added by the ops screens (track M4); merged into Icon.tsx's map.
type Glyph = { d?: string[]; circles?: [number, number, number][]; rects?: [number, number, number, number, number][]; flip?: boolean }

export const OPS_ICONS: Record<string, Glyph> = {
  video: { rects: [[2.5, 6, 13, 12, 2.5]], d: ['M15.5 10.5l6-3.5v10l-6-3.5'] },
  play: { d: ['M7 4.5v15l12-7.5z'], flip: true },
  scan: { d: ['M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2', 'M4 12h16'] },
  pulse: { d: ['M3 12h4l2.5-6 4 12 2.5-6H21'] },
  restore: { d: ['M4 12a8 8 0 1 0 2.4-5.7L4 8.5', 'M4 4v4.5h4.5', 'M12 8v4l3 2'] },
  tablet: { rects: [[4.5, 2.5, 15, 19, 2.5]], d: ['M11 18.5h2'] },
  database: { d: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  swap: { d: ['M7 4L3.5 7.5 7 11', 'M3.5 7.5H17', 'M17 13l3.5 3.5L17 20', 'M20.5 16.5H7'] },
  smile: { circles: [[12, 12, 9], [9, 10, 1], [15, 10, 1]], d: ['M8.5 14.5a4.5 4.5 0 0 0 7 0'] },
}
