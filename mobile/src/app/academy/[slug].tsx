import React, { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { pickLang, plainLesson, quizComplete, toggleAnswer, type LangText } from '@/lib/growth/core'
import { Badge, Btn, Loader, Screen, Segmented, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, useRunner } from '@/components/CrmKit'
import { Guard, Panel, openWeb } from '@/components/GrowthKit'

interface Detail {
  course: { slug: string; title: LangText; summary: LangText; pass_pct: number; is_certification: boolean }
  lessons: { id: string; title: LangText; body: LangText; video_embed: string | null; duration_min: number }[]
  quiz: { id: string; prompt: LangText; options: { id: string; text: LangText }[]; multiple: boolean }[]
  progress: { completed_lessons: string[]; best_score_pct: number; attempts: number; passed_at: string | null; progress_pct: number }
}
interface Result { score_pct: number; passed: boolean; pass_pct: number; correct_count: number; total: number; questions: { id: string; correct: boolean; explanation: LangText }[] }

export default function Course() {
  const gt = useGT()
  return <Screen><Guard feature="allow_academy" area={gt('gr_academy')}><Body /></Guard></Screen>
}

function Body() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  const { lang } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [tab, setTab] = useState<'lessons' | 'quiz'>('lessons')
  const [open, setOpen] = useState<string | null>(null)
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  const [result, setResult] = useState<Result | null>(null)
  const d = useApi<Detail>(slug ? `/api/platform-growth/academy/courses/${slug}` : null)
  if (d.error && !d.data) return <><TopBar title={gt('gr_academy')} /><GateView error={d.error} area={gt('gr_academy')} onRetry={d.reload} /></>
  if (!d.data) return <><TopBar title={gt('gr_academy')} /><Loader /></>
  const { course, lessons, quiz, progress } = d.data
  const done = new Set(progress.completed_lessons)

  const mark = (id: string, v: boolean) => run(id, () => api(`/api/platform-growth/academy/courses/${course.slug}/lessons/${id}`, { method: 'POST', body: { done: v } }), undefined, d.silentReload)
  const submit = () => run('quiz', async () => {
    const r = await api<Result>(`/api/platform-growth/academy/courses/${course.slug}/quiz`, { method: 'POST', body: { answers } })
    setResult(r)
    toast(r.passed ? gt('gr_ac_passed', { n: r.score_pct }) : gt('gr_ac_failed', { n: r.score_pct, pass: r.pass_pct }), r.passed ? 'ok' : 'error')
  }, undefined, d.silentReload)

  return (
    <View style={{ flex: 1 }}>
      <TopBar title={pickLang(course.title, lang)} subtitle={gt('gr_ac_progress', { n: progress.progress_pct })} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 12 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        {quiz.length ? (
          <View style={{ paddingHorizontal: 16 }}>
            <Segmented value={tab} onChange={setTab} items={[{ key: 'lessons', label: gt('gr_ac_lessons') }, { key: 'quiz', label: gt('gr_ac_quiz') }]} />
          </View>
        ) : null}
        {tab === 'lessons' ? lessons.map((l, i) => {
          const isOpen = open === l.id
          return (
            <Panel key={l.id}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(isOpen ? null : l.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: done.has(l.id) ? C.successBg : C.lineSoft, alignItems: 'center', justifyContent: 'center' }}>
                  {done.has(l.id) ? <Icon name="check" size={15} color={C.success} /> : <T w="bold" size={12} color={C.muted}>{String(i + 1)}</T>}
                </View>
                <View style={{ flex: 1 }}>
                  <T w="semibold" size={14.5}>{pickLang(l.title, lang)}</T>
                  {l.duration_min ? <T size={12} color={C.muted}>{gt('gr_ac_minutes', { n: l.duration_min })}</T> : null}
                </View>
                <Icon name="chevron" size={15} color="#9BB0B2" />
              </Pressable>
              {isOpen ? (
                <View style={{ gap: 10 }}>
                  {plainLesson(pickLang(l.body, lang)).map((p, j) => <T key={j} size={14} selectable>{p}</T>)}
                  {l.video_embed ? <Btn title={gt('gr_ac_watch')} icon="eye" variant="outline" size="sm" onPress={() => void openWeb(l.video_embed!)} /> : null}
                  <Btn title={done.has(l.id) ? gt('gr_ac_mark_undone') : gt('gr_ac_mark_done')} icon={done.has(l.id) ? undefined : 'check'} variant={done.has(l.id) ? 'outline' : 'teal'} size="sm"
                    loading={busy === l.id} onPress={() => void mark(l.id, !done.has(l.id))} />
                </View>
              ) : null}
            </Panel>
          )
        }) : (
          <>
            <Panel>
              <T size={13} color={C.muted}>{gt('gr_ac_quiz_intro', { pass: course.pass_pct, best: progress.best_score_pct, n: progress.attempts })}</T>
              {progress.passed_at ? <Badge label={gt('gr_ac_passed_badge')} tone="success" dot /> : null}
            </Panel>
            {quiz.map((q, i) => {
              const res = result?.questions.find(x => x.id === q.id)
              return (
                <Panel key={q.id} title={`${i + 1}. ${pickLang(q.prompt, lang)}`}>
                  {q.multiple ? <T size={12} color={C.muted}>{gt('gr_ac_pick_all')}</T> : null}
                  {q.options.map(o => {
                    const on = (answers[q.id] || []).includes(o.id)
                    return (
                      <Pressable key={o.id} accessibilityRole={q.multiple ? 'checkbox' : 'radio'} accessibilityState={q.multiple ? { checked: on } : { selected: on }}
                        onPress={() => { setResult(null); setAnswers(a => ({ ...a, [q.id]: toggleAnswer(a[q.id], o.id, q.multiple) })) }}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1.5, borderColor: on ? C.teal : C.line, backgroundColor: on ? C.chip : C.surface }}>
                        <View style={{ width: 20, height: 20, borderRadius: q.multiple ? 6 : 10, borderWidth: 2, borderColor: on ? C.teal : C.lineStrong, backgroundColor: on ? C.teal : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                          {on ? <Icon name="check" size={12} color="#FFFFFF" /> : null}
                        </View>
                        <T size={14} style={{ flex: 1 }}>{pickLang(o.text, lang)}</T>
                      </Pressable>
                    )
                  })}
                  {res ? (
                    <View style={{ flexDirection: 'row', gap: 8, padding: 10, borderRadius: 12, backgroundColor: res.correct ? C.successBg : C.dangerBg }}>
                      <Icon name={res.correct ? 'checkCircle' : 'xCircle'} size={16} color={res.correct ? C.success : C.danger} />
                      <T size={13} color={res.correct ? C.success : C.danger} style={{ flex: 1 }}>{pickLang(res.explanation, lang) || (res.correct ? gt('gr_ac_right') : gt('gr_ac_wrong'))}</T>
                    </View>
                  ) : null}
                </Panel>
              )
            })}
            <View style={{ paddingHorizontal: 16 }}>
              <Btn title={gt('gr_ac_submit')} variant="teal" size="md" disabled={!quizComplete(quiz, answers)} loading={busy === 'quiz'} onPress={() => void submit()} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  )
}
