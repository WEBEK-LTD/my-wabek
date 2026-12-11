// Signature box for proof of delivery: finger strokes as points 0…1; the
// server draws the SVG itself (lib/delivery/core.ts signatureSvg).
import React, { useMemo, useRef, useState } from 'react'
import { PanResponder, View, type LayoutChangeEvent } from 'react-native'
import Svg, { Line, Path } from 'react-native-svg'
import { C } from '@/lib/theme'

export type Strokes = [number, number][][]

export function SignaturePad({ value, onChange }: { value: Strokes; onChange: (s: Strokes) => void }) {
  const size = useRef({ w: 1, h: 1 })
  const ref = useRef(value)
  ref.current = value
  const [, force] = useState(0)
  const pt = (x: number, y: number): [number, number] => [Math.round((x / size.current.w) * 1000) / 1000, Math.round((y / size.current.h) * 1000) / 1000]
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => { onChange([...ref.current, [pt(e.nativeEvent.locationX, e.nativeEvent.locationY)]]) },
    onPanResponderMove: e => {
      const cur = ref.current
      if (!cur.length) return
      const last = cur[cur.length - 1]
      const p = pt(e.nativeEvent.locationX, e.nativeEvent.locationY)
      const prev = last[last.length - 1]
      if (prev && Math.abs(prev[0] - p[0]) + Math.abs(prev[1] - p[1]) < 0.004) return
      onChange([...cur.slice(0, -1), [...last, p]])
    },
  }), [onChange])
  const onLayout = (e: LayoutChangeEvent) => { size.current = { w: e.nativeEvent.layout.width || 1, h: e.nativeEvent.layout.height || 1 }; force(n => n + 1) }
  const d = value.map(s => s.map((p, i) => `${i ? 'L' : 'M'}${(p[0] * 600).toFixed(1)} ${(p[1] * 240).toFixed(1)}`).join(' ') + (s.length === 1 ? ' l0.1 0' : '')).join(' ')
  return (
    <View onLayout={onLayout} {...pan.panHandlers}
      style={{ aspectRatio: 5 / 2, width: '100%', borderRadius: 16, borderWidth: 2, borderStyle: 'dashed', borderColor: C.line, backgroundColor: '#FFFFFF', overflow: 'hidden', direction: 'ltr' }}>
      <Svg width="100%" height="100%" viewBox="0 0 600 240" pointerEvents="none">
        <Line x1="40" y1="190" x2="560" y2="190" stroke="#CBD5D7" strokeWidth={2} />
        <Path d={d} fill="none" stroke="#0B1F24" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  )
}
