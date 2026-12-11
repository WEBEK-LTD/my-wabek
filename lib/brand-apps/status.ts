// Branded app request lifecycle (#124): draft → requested → building → in_review → live,
// with changes_needed / rejected. Pure.
export const BRAND_APP_STATUSES = ['draft', 'requested', 'changes_needed', 'building', 'in_review', 'live', 'rejected'] as const
export type BrandAppStatus = (typeof BRAND_APP_STATUSES)[number]

/** The 4 customer-facing milestones of the tracker. */
export const MILESTONES = ['requested', 'building', 'in_review', 'live'] as const
export function milestoneIndex(s: string): number {
  if (s === 'draft') return -1
  if (s === 'changes_needed' || s === 'rejected') return 0
  return MILESTONES.indexOf(s as (typeof MILESTONES)[number])
}

export const ADMIN_TRANSITIONS: Record<BrandAppStatus, BrandAppStatus[]> = {
  draft: [],
  requested: ['changes_needed', 'building', 'rejected'],
  changes_needed: ['requested', 'rejected'],
  building: ['requested', 'changes_needed', 'in_review'],
  in_review: ['building', 'changes_needed', 'live', 'rejected'],
  live: ['building'], // an update build
  rejected: ['requested'],
}
export const adminCanMove = (from: string, to: string) => (ADMIN_TRANSITIONS[from as BrandAppStatus] || []).includes(to as BrandAppStatus)

/** The reseller edits the request while it is a draft or when the team asked for changes. */
export const customerCanEdit = (s: string) => s === 'draft' || s === 'changes_needed'
/** …and submits it from there. */
export const customerCanSubmit = customerCanEdit
