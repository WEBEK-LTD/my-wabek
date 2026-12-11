// Who hears about a customer's reply on a portal ticket (crm/gaps #4). PURE.
//
// The account owner always; the assignee too while they are an active member
// who may still see the support section. Never the same person twice.

export function ticketReplyRecipients(p: {
  ownerId: string
  assigneeId: string | null
  /** Active members allowed to see support (null = lookup failed → only the owner). */
  allowedMembers: Set<string> | null
}): string[] {
  const out = [p.ownerId]
  const a = p.assigneeId
  if (a && a !== p.ownerId && p.allowedMembers?.has(a)) out.push(a)
  return out
}

/** One-line preview of the reply for the bell / email (whitespace folded, clipped). */
export function replyPreview(body: string, max = 140): string {
  const t = String(body || '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
