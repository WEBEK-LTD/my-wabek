// Public (API) shape of a ticket.
export function publicTicket(t: Record<string, any>) {
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    description: t.description ?? null,
    status: t.status,
    priority: t.priority,
    category: t.category ? { id: t.category.id, name: t.category.name } : null,
    contact: t.contact ? { id: t.contact.id, name: t.contact.name ?? null, phone: t.contact.phone } : null,
    assignee_id: t.assignee_id ?? null,
    source: t.source,
    tags: t.tags || [],
    sla: {
      first_response_due_at: t.first_response_due_at ?? null,
      first_response_at: t.first_response_at ?? null,
      resolution_due_at: t.resolution_due_at ?? null,
      breached: !!t.sla_breached,
      escalation_level: t.escalation_level ?? 0,
    },
    resolved_at: t.resolved_at ?? null,
    closed_at: t.closed_at ?? null,
    created_at: t.created_at,
    updated_at: t.updated_at,
  }
}
