// Small helpers shared by the academy pages.
import { pickText, type LangText } from '@/lib/platform-growth/academy/core'
import messages from '@/locales/dashboard/platform-growth/academy'
import { translate } from '@/lib/i18n-local'

export type { LangText }
export const textIn = (v: LangText | null | undefined, lang: string) => pickText(v, lang)

/** Direction of a localized text actually shown (English fallback inside an Arabic UI stays LTR). */
export function textDir(v: LangText | null | undefined, lang: string): 'rtl' | 'ltr' {
  const shown = pickText(v, lang)
  return /[؀-ۿ]/.test(shown.slice(0, 80)) ? 'rtl' : 'ltr'
}

/** API error code → translated text (feature codes of the academy endpoints). */
export function academyCodes(lang: string): Record<string, string> {
  const k = (key: keyof typeof messages.en) => translate(messages, lang, key)
  return {
    course_not_found: k('err_course_not_found'), lesson_not_found: k('err_lesson_not_found'), no_quiz: k('err_no_quiz'),
    invalid_answers: k('err_invalid_answers'), not_eligible: k('err_not_eligible'), not_reseller: k('err_not_reseller'),
    no_certificate: k('err_no_certificate'),
  }
}

export interface CatalogCourse {
  id: string; slug: string; title: LangText; summary: LangText; cover_url: string | null; level: 'beginner' | 'intermediate' | 'advanced'
  audience: 'all' | 'resellers'; is_certification: boolean; pass_pct: number; lessons: number; duration_min: number; questions: number
  completed_lessons: number; best_score_pct: number; passed_at: string | null; started: boolean; progress_pct: number
}
export interface PublicCertificate { serial: string; holder_name: string; company: string | null; issued_at: string; verify_url: string }
export interface Catalog {
  courses: CatalogCourse[]
  certification: { is_reseller: boolean; required: { id: string; slug: string; title: LangText; passed: boolean }[]; eligible: boolean }
  certificate: PublicCertificate | null
}
