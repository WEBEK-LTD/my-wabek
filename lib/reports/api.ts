// Shared request parsing for /api/reports/* and /api/v1/reports/*.
import type { NextApiRequest } from 'next'
import { localDay, parseRange, presetRange, RANGE_PRESETS, type CompareMode, type DayRange, type Granularity, type RangePreset } from './core/dates'
import { isUuid } from './server'
import type { Filters } from './data'

export const qs = (req: NextApiRequest, k: string): string => {
  const v = req.query[k]
  return typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : ''
}

/** ?preset= or ?from=&to= (account time zone "today"). */
export function rangeFromQuery(req: NextApiRequest, tz: string, maxDays = 731): DayRange {
  const today = localDay(Date.now(), tz)
  const preset = qs(req, 'preset')
  if ((RANGE_PRESETS as readonly string[]).includes(preset)) return presetRange(preset as RangePreset, today)
  return parseRange({ from: qs(req, 'from'), to: qs(req, 'to') }, today, maxDays)
}

export function compareFromQuery(req: NextApiRequest): CompareMode {
  const c = qs(req, 'compare')
  return c === 'previous' || c === 'year' ? c : 'none'
}

export function granularityFromQuery(req: NextApiRequest): Granularity | null {
  const g = qs(req, 'granularity')
  return g === 'day' || g === 'week' || g === 'month' ? g : null
}

/** Filters; owner / source need the advanced reports. */
export function filtersFromQuery(req: NextApiRequest, advanced: boolean): Filters {
  const pipeline = qs(req, 'pipeline_id'), owner = qs(req, 'owner_id'), source = qs(req, 'source').trim().toLowerCase()
  return {
    pipeline_id: isUuid(pipeline) ? pipeline : null,
    owner_id: advanced && isUuid(owner) ? owner : null,
    source: advanced && source && source.length <= 40 ? source : null,
  }
}
