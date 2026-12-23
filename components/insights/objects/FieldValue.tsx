// One value of a custom object's record, written the way its field type is read.
import React from 'react'
import { useMoney } from '@/components/insights/shared'
import { useT } from '@/lib/i18n-local'
import type { ObjectField } from '@/lib/crm-objects/core'
import dict from '@/locales/dashboard/insights/objects'

export function FieldValue({ f, v }: { f: ObjectField; v: string | undefined }) {
  const { fmtDate, fmtNumber } = useT(dict)
  const money = useMoney(f.currency)
  if (!v) return <span className="text-muted">—</span>
  if (f.type === 'currency') return <span className="tabular">{money(Number(v))}</span>
  if (f.type === 'number') return <span className="tabular">{fmtNumber(Number(v))}</span>
  if (f.type === 'date') return <span className="tabular">{fmtDate(v)}</span>
  if (f.type === 'file') return <a href={v} target="_blank" rel="noreferrer noopener" className="text-link hover:underline" onClick={e => e.stopPropagation()}>↗</a>
  return <span dir="auto">{v}</span>
}
