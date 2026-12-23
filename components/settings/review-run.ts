import type { ReviewNowResult } from '@/lib/ai-review-engine'

export type ReviewBatch = ReviewNowResult & { began: string }

/**
 * "Review new chats" reviews one batch per request: ask again until every chat that
 * was waiting when it began was tried once. Chats that failed today come last; go on
 * with those only while they succeed.
 */
export async function reviewAll(ask: (began?: string) => Promise<ReviewBatch>, onBatch: (reviewed: number, last: ReviewBatch) => unknown): Promise<ReviewBatch> {
  let last: ReviewBatch | undefined
  let reviewed = 0
  let failed = 0
  let idle = 0
  for (;;) {
    last = await ask(last?.began)
    const progress = last.reviewed + last.partial > 0
    reviewed += last.reviewed
    failed += last.failed
    // Nothing done although chats are waiting: another run took the same ones a moment earlier.
    idle = progress || last.failed ? 0 : idle + 1
    await onBatch(reviewed, last)
    if (last.status !== 'ok' || idle > 2 || !(last.untried || (progress && last.remaining > failed))) return last
  }
}
