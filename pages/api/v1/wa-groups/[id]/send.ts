import type { NextApiRequest, NextApiResponse } from 'next'
import { v1GroupsDbError, v1LoadGroup, v1WaGroups } from '@/lib/wa-groups/api-v1'
import { SEND_ERRORS } from '@/lib/wa-groups/api'
import { cleanSendInput } from '@/lib/wa-groups/core'
import { recordGroupFailures, sendToGroup } from '@/lib/wa-groups/server'

// POST /api/v1/wa-groups/{id}/send — post a message in a WhatsApp group from its
// WhatsApp Web number, like a reply in the dashboard's group inbox
// (lib/wa-groups/server.ts sendToGroup: admins-only groups, the number's daily
// group-message cap, SSRF-safe media URLs).
// Body: { text, media_url? (https), media_type?: image|video|audio|document, media_mime_type?, media_filename? }.
// Permission: send. Plan: allow_wa_groups.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1WaGroups(req, res, { permission: 'send', methods: ['POST'] })
  if (!g) return
  const group = await v1LoadGroup(g, res, req.query.id)
  if (!group) return
  const input = cleanSendInput(g.body)
  if ('error' in input) {
    await recordGroupFailures(g.db, [{ userId: g.ownerId, groupId: group.id, instanceId: group.instance_id, input: { text: typeof g.body.text === 'string' ? g.body.text.slice(0, 4096) : '' }, sentBy: g.actorId, error: input.error }])
    return res.status(400).json({ success: false, error: input.error, code: input.error })
  }
  try {
    const r = await sendToGroup(g.db, { group, input, sentBy: g.actorId })
    if (!r.ok) return res.status(SEND_ERRORS[r.error] || 502).json({ success: false, error: r.error, code: r.error })
    return res.status(200).json({ success: true, id: r.id || null, message_id: r.messageId, group_id: group.id })
  } catch (e) { return v1GroupsDbError(res, e, 'send') }
}
