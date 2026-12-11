import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getClientIp, logAction } from '@/lib/middleware'
import { allowMethods } from '@/lib/platform-growth/http'
import { academyFail } from '@/lib/platform-growth/academy/api'
import { adminListCourses, adminSaveCourse, parseCourseInput } from '@/lib/platform-growth/academy/server'

// GET  /api/admin/academy/courses — every course (drafts included) with counts
// POST /api/admin/academy/courses — create a course with its lessons and quiz
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  try {
    if (req.method === 'GET') return res.status(200).json({ courses: await adminListCourses() })
    const input = parseCourseInput((req.body || {}) as Record<string, unknown>)
    const id = await adminSaveCourse(null, input)
    await logAction({ userId: admin.userId, action: 'academy_course_created', resource: 'academy_course', resourceId: id, details: { slug: input.course.slug }, ipAddress: getClientIp(req) })
    return res.status(201).json({ id })
  } catch (e) { return academyFail(res, 'admin courses', e) }
}
