// Academy (roadmap #127) — database access. Learners: any signed-in person
// (owner or team member) of an account whose plan has allow_academy;
// progress is per person (user_id) and kept with the account (account_id).
// Courses with audience 'resellers' are only for approved resellers.
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import {
  certificationState, cleanImageUrls, cleanLangText, cleanOptions, courseProgressPct, gradeQuiz, makeSerial,
  normalizeSerial, pickText, slugify, SLUG_RE, videoEmbedUrl, COURSE_AUDIENCES, COURSE_LEVELS,
  type CertificationState, type LangText, type OptionInput, type QuizAnswers,
} from './core'

type DB = ReturnType<typeof supabaseAdmin>

export class AcademyError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export interface CourseRow {
  id: string; slug: string; title: LangText; summary: LangText; cover_url: string | null; level: string; audience: string
  is_certification: boolean; pass_pct: number; is_published: boolean; sort_order: number; created_at: string; updated_at: string
}
export interface LessonRow {
  id: string; course_id: string; sort_order: number; title: LangText; body: LangText; video_url: string | null
  image_urls: string[]; duration_min: number
}
export interface QuestionRow {
  id: string; course_id: string; sort_order: number; prompt: LangText; options: OptionInput[]; correct: string[]; explanation: LangText
}
interface ProgressRow { course_id: string; completed_lessons: string[]; best_score_pct: number; attempts: number; passed_at: string | null; updated_at: string }
export interface CertificateRow {
  id: string; user_id: string; serial: string; holder_name: string; company: string | null; course_ids: string[]
  issued_at: string; revoked_at: string | null; revoked_reason: string | null
}

const COURSE_COLS = 'id, slug, title, summary, cover_url, level, audience, is_certification, pass_pct, is_published, sort_order, created_at, updated_at'
const LESSON_COLS = 'id, course_id, sort_order, title, body, video_url, image_urls, duration_min'
const QUESTION_COLS = 'id, course_id, sort_order, prompt, options, correct, explanation'
const CERT_COLS = 'id, user_id, serial, holder_name, company, course_ids, issued_at, revoked_at, revoked_reason'

function must<T>(r: { data: T | null; error: { message?: string; code?: string } | null }): T {
  if (r.error) throw r.error
  return r.data as T
}

export async function isApprovedReseller(db: DB, accountId: string): Promise<boolean> {
  const { data, error } = await db.from('reseller_profiles').select('is_approved').eq('user_id', accountId).maybeSingle()
  if (error) return false
  return data?.is_approved === true
}

// ── Learner ─────────────────────────────────────────────────────────────────

export interface LearnerCtx { learnerId: string; accountId: string }

async function visibleCourses(db: DB, reseller: boolean): Promise<CourseRow[]> {
  let q = db.from('academy_courses').select(COURSE_COLS).eq('is_published', true).order('sort_order').order('created_at')
  if (!reseller) q = q.eq('audience', 'all')
  return must(await q) as CourseRow[]
}

async function progressMap(db: DB, learnerId: string, courseIds: string[]): Promise<Map<string, ProgressRow>> {
  if (!courseIds.length) return new Map()
  const rows = must(await db.from('academy_progress').select('course_id, completed_lessons, best_score_pct, attempts, passed_at, updated_at')
    .eq('user_id', learnerId).in('course_id', courseIds)) as ProgressRow[]
  return new Map(rows.map(r => [r.course_id, r]))
}

export async function liveCertificate(db: DB, userId: string): Promise<CertificateRow | null> {
  const { data, error } = await db.from('academy_certificates').select(CERT_COLS).eq('user_id', userId).is('revoked_at', null).maybeSingle()
  if (error) throw error
  return (data as CertificateRow | null) || null
}

async function certification(db: DB, ctx: LearnerCtx, reseller: boolean): Promise<CertificationState & { courses: { id: string; slug: string; title: LangText }[] }> {
  const certCourses = must(await db.from('academy_courses').select('id, slug, title').eq('is_published', true).eq('is_certification', true).order('sort_order')) as { id: string; slug: string; title: LangText }[]
  const prog = await progressMap(db, ctx.learnerId, certCourses.map(c => c.id))
  const passed = certCourses.filter(c => prog.get(c.id)?.passed_at).map(c => c.id)
  return { ...certificationState({ isApprovedReseller: reseller, certificationCourseIds: certCourses.map(c => c.id), passedCourseIds: passed }), courses: certCourses }
}

export async function catalog(ctx: LearnerCtx) {
  const db = supabaseAdmin()
  const reseller = await isApprovedReseller(db, ctx.accountId)
  const courses = await visibleCourses(db, reseller)
  const ids = courses.map(c => c.id)
  const [lessons, questions, prog] = await Promise.all([
    ids.length ? must(await db.from('academy_lessons').select('id, course_id, duration_min').in('course_id', ids)) as { id: string; course_id: string; duration_min: number }[] : [],
    ids.length ? must(await db.from('academy_questions').select('id, course_id').in('course_id', ids)) as { id: string; course_id: string }[] : [],
    progressMap(db, ctx.learnerId, ids),
  ])
  const list = courses.map(c => {
    const ls = lessons.filter(l => l.course_id === c.id)
    const lessonIds = new Set(ls.map(l => l.id))
    const p = prog.get(c.id)
    const completed = (p?.completed_lessons || []).filter(id => lessonIds.has(id)).length
    const hasQuiz = questions.some(q => q.course_id === c.id)
    return {
      id: c.id, slug: c.slug, title: c.title, summary: c.summary, cover_url: c.cover_url, level: c.level, audience: c.audience,
      is_certification: c.is_certification, pass_pct: c.pass_pct,
      lessons: ls.length, duration_min: ls.reduce((s, l) => s + (l.duration_min || 0), 0), questions: questions.filter(q => q.course_id === c.id).length,
      completed_lessons: completed, best_score_pct: p?.best_score_pct || 0, passed_at: p?.passed_at || null, started: !!p,
      progress_pct: courseProgressPct({ lessons: ls.length, completed, hasQuiz, passed: !!p?.passed_at }),
    }
  })
  const cert = await certification(db, ctx, reseller)
  const certificate = reseller ? await liveCertificate(db, ctx.learnerId) : null
  return {
    courses: list,
    certification: { is_reseller: reseller, required: cert.courses.map(c => ({ ...c, passed: cert.passed.includes(c.id) })), eligible: cert.eligible },
    certificate: certificate ? publicCert(certificate) : null,
  }
}

function publicCert(c: CertificateRow) {
  return { serial: c.serial, holder_name: c.holder_name, company: c.company, issued_at: c.issued_at, verify_url: verifyUrl(c.serial) }
}

export function verifyUrl(serial: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')
  return `${base}/academy/verify/${encodeURIComponent(serial)}`
}

async function courseBySlug(db: DB, slug: string, reseller: boolean): Promise<CourseRow> {
  if (!SLUG_RE.test(slug)) throw new AcademyError(404, 'course_not_found', 'Course not found')
  const { data, error } = await db.from('academy_courses').select(COURSE_COLS).ilike('slug', slug).eq('is_published', true).maybeSingle()
  if (error) throw error
  const c = data as CourseRow | null
  if (!c || (c.audience === 'resellers' && !reseller)) throw new AcademyError(404, 'course_not_found', 'Course not found')
  return c
}

export async function courseDetail(ctx: LearnerCtx, slug: string) {
  const db = supabaseAdmin()
  const reseller = await isApprovedReseller(db, ctx.accountId)
  const c = await courseBySlug(db, slug, reseller)
  const [lessons, questions, prog] = await Promise.all([
    db.from('academy_lessons').select(LESSON_COLS).eq('course_id', c.id).order('sort_order').order('created_at').then(must) as Promise<LessonRow[]>,
    db.from('academy_questions').select('id, sort_order, prompt, options, correct').eq('course_id', c.id).order('sort_order').order('created_at').then(must) as Promise<(Pick<QuestionRow, 'id' | 'sort_order' | 'prompt' | 'options' | 'correct'>)[]>,
    progressMap(db, ctx.learnerId, [c.id]),
  ])
  const p = prog.get(c.id)
  const lessonIds = new Set(lessons.map(l => l.id))
  const completed = (p?.completed_lessons || []).filter(id => lessonIds.has(id))
  return {
    course: { id: c.id, slug: c.slug, title: c.title, summary: c.summary, level: c.level, audience: c.audience, is_certification: c.is_certification, pass_pct: c.pass_pct, cover_url: c.cover_url },
    lessons: lessons.map(l => ({ id: l.id, title: l.title, body: l.body, video_embed: videoEmbedUrl(l.video_url), image_urls: l.image_urls || [], duration_min: l.duration_min })),
    // Never the correct answers: the server grades.
    quiz: questions.map(q => ({ id: q.id, prompt: q.prompt, options: q.options || [], multiple: (q.correct || []).length > 1 })),
    progress: {
      completed_lessons: completed, best_score_pct: p?.best_score_pct || 0, attempts: p?.attempts || 0, passed_at: p?.passed_at || null,
      progress_pct: courseProgressPct({ lessons: lessons.length, completed: completed.length, hasQuiz: questions.length > 0, passed: !!p?.passed_at }),
    },
  }
}

async function ensureProgress(db: DB, ctx: LearnerCtx, courseId: string): Promise<ProgressRow> {
  const { data, error } = await db.from('academy_progress').select('course_id, completed_lessons, best_score_pct, attempts, passed_at, updated_at')
    .eq('user_id', ctx.learnerId).eq('course_id', courseId).maybeSingle()
  if (error) throw error
  if (data) return data as ProgressRow
  const ins = await db.from('academy_progress').upsert({ user_id: ctx.learnerId, account_id: ctx.accountId, course_id: courseId }, { onConflict: 'user_id,course_id', ignoreDuplicates: true })
    .select('course_id, completed_lessons, best_score_pct, attempts, passed_at, updated_at').maybeSingle()
  if (ins.error) throw ins.error
  if (ins.data) return ins.data as ProgressRow
  const again = must(await db.from('academy_progress').select('course_id, completed_lessons, best_score_pct, attempts, passed_at, updated_at')
    .eq('user_id', ctx.learnerId).eq('course_id', courseId).single()) as ProgressRow
  return again
}

export async function setLessonDone(ctx: LearnerCtx, slug: string, lessonId: string, done: boolean) {
  const db = supabaseAdmin()
  const reseller = await isApprovedReseller(db, ctx.accountId)
  const c = await courseBySlug(db, slug, reseller)
  const { data: lesson, error } = await db.from('academy_lessons').select('id').eq('id', lessonId).eq('course_id', c.id).maybeSingle()
  if (error) throw error
  if (!lesson) throw new AcademyError(404, 'lesson_not_found', 'Lesson not found')
  const p = await ensureProgress(db, ctx, c.id)
  const set = new Set(p.completed_lessons || [])
  if (done) set.add(lessonId); else set.delete(lessonId)
  const completed = Array.from(set)
  const upd = await db.from('academy_progress').update({ completed_lessons: completed, updated_at: new Date().toISOString() })
    .eq('user_id', ctx.learnerId).eq('course_id', c.id)
  if (upd.error) throw upd.error
  return { completed_lessons: completed }
}

export async function submitQuiz(ctx: LearnerCtx, slug: string, answers: QuizAnswers) {
  const db = supabaseAdmin()
  const reseller = await isApprovedReseller(db, ctx.accountId)
  const c = await courseBySlug(db, slug, reseller)
  const questions = must(await db.from('academy_questions').select('id, options, correct, explanation').eq('course_id', c.id)) as Pick<QuestionRow, 'id' | 'options' | 'correct' | 'explanation'>[]
  if (!questions.length) throw new AcademyError(400, 'no_quiz', 'This course has no quiz')
  const clean: QuizAnswers = {}
  for (const q of questions) {
    const a = (answers as Record<string, unknown>)?.[q.id]
    if (Array.isArray(a)) clean[q.id] = a.slice(0, 10).map(String)
  }
  const result = gradeQuiz(questions.map(q => ({ id: q.id, correct: q.correct || [], optionIds: (q.options || []).map(o => o.id) })), clean, c.pass_pct)
  const p = await ensureProgress(db, ctx, c.id)
  const now = new Date().toISOString()
  const ins = await db.from('academy_attempts').insert({ user_id: ctx.learnerId, course_id: c.id, score_pct: result.scorePct, passed: result.passed, answers: clean })
  if (ins.error) throw ins.error
  const upd = await db.from('academy_progress').update({
    attempts: (p.attempts || 0) + 1,
    best_score_pct: Math.max(p.best_score_pct || 0, result.scorePct),
    passed_at: p.passed_at || (result.passed ? now : null),
    updated_at: now,
  }).eq('user_id', ctx.learnerId).eq('course_id', c.id)
  if (upd.error) throw upd.error

  let certificate: ReturnType<typeof publicCert> | null = null
  if (result.passed && c.is_certification) {
    try { certificate = await claimCertificate(ctx, { quiet: true }) } catch (e) { console.error('[academy] auto certificate failed:', (e as Error).message) }
  }
  return {
    score_pct: result.scorePct, passed: result.passed, pass_pct: c.pass_pct, correct_count: result.correctCount, total: result.total,
    questions: questions.map(q => ({ id: q.id, correct: result.perQuestion[q.id], explanation: q.explanation || {} })),
    certificate,
  }
}

/** Issues the certificate when the learner is eligible. `quiet`: null instead of an error when not eligible. */
export async function claimCertificate(ctx: LearnerCtx, opts: { quiet?: boolean } = {}): Promise<ReturnType<typeof publicCert> | null> {
  const db = supabaseAdmin()
  const reseller = await isApprovedReseller(db, ctx.accountId)
  const existing = await liveCertificate(db, ctx.learnerId)
  if (existing) return publicCert(existing)
  const state = await certification(db, ctx, reseller)
  if (!state.eligible) {
    if (opts.quiet) return null
    throw new AcademyError(403, reseller ? 'not_eligible' : 'not_reseller', reseller ? 'Pass every certification course first' : 'Certification is for approved resellers')
  }
  const { data: user } = await db.from('users').select('name, email').eq('id', ctx.learnerId).maybeSingle()
  const { data: wl } = await db.from('white_label_settings').select('brand_name').eq('user_id', ctx.accountId).maybeSingle()
  const holder = String(user?.name || user?.email || '').trim().slice(0, 120) || 'WABEK partner'
  for (let i = 0; i < 5; i++) {
    const row = { user_id: ctx.learnerId, serial: makeSerial(n => randomBytes(n)), holder_name: holder, company: (wl?.brand_name as string | undefined)?.slice(0, 120) || null, course_ids: state.required }
    const { data, error } = await db.from('academy_certificates').insert(row).select(CERT_COLS).single()
    if (!error) return publicCert(data as CertificateRow)
    if (error.code !== '23505') throw error
    const again = await liveCertificate(db, ctx.learnerId) // issued concurrently
    if (again) return publicCert(again)
  }
  throw new AcademyError(500, 'server_error', 'Could not issue the certificate')
}

// ── Public verification ─────────────────────────────────────────────────────

export async function verifyCertificate(rawSerial: unknown) {
  const serial = normalizeSerial(rawSerial)
  if (!serial) return null
  const db = supabaseAdmin()
  const { data, error } = await db.from('academy_certificates').select(CERT_COLS).ilike('serial', serial).maybeSingle()
  if (error) throw error
  const c = data as CertificateRow | null
  if (!c) return null
  const courses = c.course_ids?.length
    ? must(await db.from('academy_courses').select('id, title').in('id', c.course_ids)) as { id: string; title: LangText }[]
    : []
  return {
    serial: c.serial, status: c.revoked_at ? 'revoked' as const : 'valid' as const,
    holder_name: c.holder_name, company: c.company, issued_at: c.issued_at, revoked_at: c.revoked_at,
    courses: courses.map(x => x.title),
  }
}

export async function certificateForPdf(learnerId: string): Promise<CertificateRow & { courses: LangText[] } | null> {
  const db = supabaseAdmin()
  const c = await liveCertificate(db, learnerId)
  if (!c) return null
  const courses = c.course_ids?.length ? must(await db.from('academy_courses').select('title').in('id', c.course_ids)) as { title: LangText }[] : []
  return { ...c, courses: courses.map(x => x.title) }
}

// ── Admin ───────────────────────────────────────────────────────────────────

export async function adminListCourses() {
  const db = supabaseAdmin()
  const courses = must(await db.from('academy_courses').select(COURSE_COLS).order('sort_order').order('created_at')) as CourseRow[]
  const ids = courses.map(c => c.id)
  const [lessons, questions, prog] = await Promise.all([
    ids.length ? must(await db.from('academy_lessons').select('course_id').in('course_id', ids)) as { course_id: string }[] : [],
    ids.length ? must(await db.from('academy_questions').select('course_id').in('course_id', ids)) as { course_id: string }[] : [],
    ids.length ? must(await db.from('academy_progress').select('course_id, passed_at').in('course_id', ids)) as { course_id: string; passed_at: string | null }[] : [],
  ])
  return courses.map(c => ({
    ...c,
    lessons: lessons.filter(l => l.course_id === c.id).length,
    questions: questions.filter(q => q.course_id === c.id).length,
    learners: prog.filter(p => p.course_id === c.id).length,
    passed: prog.filter(p => p.course_id === c.id && p.passed_at).length,
  }))
}

export async function adminGetCourse(id: string) {
  const db = supabaseAdmin()
  const { data, error } = await db.from('academy_courses').select(COURSE_COLS).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new AcademyError(404, 'course_not_found', 'Course not found')
  const [lessons, questions] = await Promise.all([
    db.from('academy_lessons').select(LESSON_COLS).eq('course_id', id).order('sort_order').order('created_at').then(must),
    db.from('academy_questions').select(QUESTION_COLS).eq('course_id', id).order('sort_order').order('created_at').then(must),
  ])
  return { course: data as CourseRow, lessons: lessons as LessonRow[], questions: questions as QuestionRow[] }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validates the editor payload; throws AcademyError(400) with a field code. */
export function parseCourseInput(body: Record<string, unknown>) {
  const title = cleanLangText(body.title, 200)
  if (!title.en) throw new AcademyError(400, 'title_required', 'An English title is required')
  const slug = slugify(body.slug || title.en)
  if (!slug || !SLUG_RE.test(slug)) throw new AcademyError(400, 'invalid_slug', 'Invalid slug')
  const level = (COURSE_LEVELS as readonly string[]).includes(String(body.level)) ? String(body.level) : 'beginner'
  const audience = (COURSE_AUDIENCES as readonly string[]).includes(String(body.audience)) ? String(body.audience) : 'all'
  const passPct = Math.min(100, Math.max(1, parseInt(String(body.pass_pct ?? 80), 10) || 80))
  const cover = typeof body.cover_url === 'string' && body.cover_url.trim() ? cleanImageUrls([body.cover_url], 1)[0] || null : null
  if (typeof body.cover_url === 'string' && body.cover_url.trim() && !cover) throw new AcademyError(400, 'invalid_cover', 'The cover image must be an https URL')
  const lessonsIn = Array.isArray(body.lessons) ? body.lessons.slice(0, 60) : []
  const lessons = lessonsIn.map((l, i) => {
    const o = (l || {}) as Record<string, unknown>
    const lt = cleanLangText(o.title, 200)
    if (!lt.en) throw new AcademyError(400, 'lesson_title_required', `Lesson ${i + 1} needs an English title`)
    const video = typeof o.video_url === 'string' ? o.video_url.trim() : ''
    if (video && !videoEmbedUrl(video)) throw new AcademyError(400, 'invalid_video', `Lesson ${i + 1}: only YouTube, Vimeo or Loom links are supported`)
    return {
      id: typeof o.id === 'string' && UUID_RE.test(o.id) ? o.id : null,
      sort_order: i + 1, title: lt, body: cleanLangText(o.body, 20000), video_url: video ? video.slice(0, 500) : null,
      image_urls: cleanImageUrls(o.image_urls), duration_min: Math.min(600, Math.max(0, parseInt(String(o.duration_min ?? 5), 10) || 0)),
    }
  })
  const questionsIn = Array.isArray(body.questions) ? body.questions.slice(0, 50) : []
  const questions = questionsIn.map((q, i) => {
    const o = (q || {}) as Record<string, unknown>
    const prompt = cleanLangText(o.prompt, 500)
    if (!prompt.en) throw new AcademyError(400, 'question_prompt_required', `Question ${i + 1} needs an English prompt`)
    const options = cleanOptions(o.options)
    if (options.length < 2) throw new AcademyError(400, 'question_options', `Question ${i + 1} needs at least two options`)
    const ids = options.map(x => x.id)
    const correct = Array.isArray(o.correct) ? Array.from(new Set(o.correct.map(String))).filter(x => ids.includes(x)) : []
    if (!correct.length) throw new AcademyError(400, 'question_correct', `Question ${i + 1} needs a correct answer`)
    return {
      id: typeof o.id === 'string' && UUID_RE.test(o.id) ? o.id : null,
      sort_order: i + 1, prompt, options, correct, explanation: cleanLangText(o.explanation, 1000),
    }
  })
  return {
    course: {
      slug, title, summary: cleanLangText(body.summary, 600), cover_url: cover, level, audience,
      is_certification: body.is_certification === true, pass_pct: passPct, is_published: body.is_published === true,
      sort_order: Math.min(9999, Math.max(0, parseInt(String(body.sort_order ?? 0), 10) || 0)),
    },
    lessons, questions,
  }
}

/** Create (id null) or replace a course with its lessons and questions. Returns the course id. */
export async function adminSaveCourse(id: string | null, input: ReturnType<typeof parseCourseInput>): Promise<string> {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  // Unique slug (case-insensitive).
  const { data: clash, error: clashErr } = await db.from('academy_courses').select('id').ilike('slug', input.course.slug).limit(1)
  if (clashErr) throw clashErr
  if (clash?.length && clash[0].id !== id) throw new AcademyError(409, 'slug_taken', 'Another course already uses this slug')

  let courseId = id
  if (!courseId) {
    const r = await db.from('academy_courses').insert({ ...input.course }).select('id').single()
    if (r.error) { if (r.error.code === '23505') throw new AcademyError(409, 'slug_taken', 'Another course already uses this slug'); throw r.error }
    courseId = (r.data as { id: string }).id
  } else {
    const r = await db.from('academy_courses').update({ ...input.course, updated_at: now }).eq('id', courseId).select('id').maybeSingle()
    if (r.error) { if (r.error.code === '23505') throw new AcademyError(409, 'slug_taken', 'Another course already uses this slug'); throw r.error }
    if (!r.data) throw new AcademyError(404, 'course_not_found', 'Course not found')
  }

  // Lessons: update kept ids, insert new ones, delete the rest.
  const curLessons = must(await db.from('academy_lessons').select('id').eq('course_id', courseId)) as { id: string }[]
  const keepL = new Set(input.lessons.filter(l => l.id && curLessons.some(c => c.id === l.id)).map(l => l.id as string))
  const delL = curLessons.filter(c => !keepL.has(c.id)).map(c => c.id)
  if (delL.length) must(await db.from('academy_lessons').delete().in('id', delL).eq('course_id', courseId).select('id'))
  for (const l of input.lessons) {
    const { id: lid, ...fields } = l
    if (lid && keepL.has(lid)) must(await db.from('academy_lessons').update({ ...fields, updated_at: now }).eq('id', lid).eq('course_id', courseId).select('id'))
    else must(await db.from('academy_lessons').insert({ ...fields, course_id: courseId }).select('id'))
  }
  const curQ = must(await db.from('academy_questions').select('id').eq('course_id', courseId)) as { id: string }[]
  const keepQ = new Set(input.questions.filter(q => q.id && curQ.some(c => c.id === q.id)).map(q => q.id as string))
  const delQ = curQ.filter(c => !keepQ.has(c.id)).map(c => c.id)
  if (delQ.length) must(await db.from('academy_questions').delete().in('id', delQ).eq('course_id', courseId).select('id'))
  for (const q of input.questions) {
    const { id: qid, ...fields } = q
    if (qid && keepQ.has(qid)) must(await db.from('academy_questions').update(fields).eq('id', qid).eq('course_id', courseId).select('id'))
    else must(await db.from('academy_questions').insert({ ...fields, course_id: courseId }).select('id'))
  }
  return courseId
}

export async function adminDeleteCourse(id: string): Promise<boolean> {
  const db = supabaseAdmin()
  const r = await db.from('academy_courses').delete().eq('id', id).select('id')
  if (r.error) throw r.error
  return !!r.data?.length
}

export async function adminListCertificates(limit = 200) {
  const db = supabaseAdmin()
  const rows = must(await db.from('academy_certificates').select(CERT_COLS).order('issued_at', { ascending: false }).limit(limit)) as CertificateRow[]
  const userIds = Array.from(new Set(rows.map(r => r.user_id)))
  const users = userIds.length ? must(await db.from('users').select('id, email').in('id', userIds)) as { id: string; email: string }[] : []
  return rows.map(r => ({ ...r, email: users.find(u => u.id === r.user_id)?.email || null, verify_url: verifyUrl(r.serial) }))
}

export async function adminRevokeCertificate(id: string, reason: string): Promise<boolean> {
  const db = supabaseAdmin()
  const r = await db.from('academy_certificates').update({ revoked_at: new Date().toISOString(), revoked_reason: reason.slice(0, 300) || null })
    .eq('id', id).is('revoked_at', null).select('id')
  if (r.error) throw r.error
  return !!r.data?.length
}

export { pickText }
