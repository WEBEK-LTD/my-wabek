import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods, fail } from '@/lib/platform-growth/http'
import { academyFail } from '@/lib/platform-growth/academy/api'
import { adminDeleteCourse, adminGetCourse, adminSaveCourse, parseCourseInput } from '@/lib/platform-growth/academy/server'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET    /api/admin/academy/courses/<id> — course + lessons + quiz (with answers)
// PUT    /api/admin/academy/courses/<id> — replace course, lessons and quiz
// DELETE /api/admin/academy/courses/<id>
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT', 'DELETE'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return fail(res, 404, 'course_not_found', 'Course not found')
  try {
    if (req.method === 'GET') return res.status(200).json(await adminGetCourse(id))
    if (req.method === 'DELETE') {
      if (!(await adminDeleteCourse(id))) return fail(res, 404, 'course_not_found', 'Course not found')
      await logAction({ userId: admin.userId, action: 'academy_course_deleted', resource: 'academy_course', resourceId: id, ipAddress: getClientIp(req) })
      return res.status(200).json({ ok: true })
    }
    const input = parseCourseInput((req.body || {}) as Record<string, unknown>)
    await adminSaveCourse(id, input)
    await logAction({
      userId: admin.userId, action: 'academy_course_updated', resource: 'academy_course', resourceId: id,
      details: { slug: input.course.slug, published: input.course.is_published, lessons: input.lessons.length, questions: input.questions.length }, ipAddress: getClientIp(req),
    })
    return res.status(200).json({ id })
  } catch (e) { return academyFail(res, 'admin course', e) }
}
