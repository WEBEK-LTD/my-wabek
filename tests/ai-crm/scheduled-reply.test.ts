// AI replies handed to the every-minute job runner: node scripts/run-ts-tests.mjs tests/ai-crm
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Row } from '../governance/fake-postgrest'
import { agent, CONTACT, model, NUMBER, sent, startStack, stopStack, tables, USER } from './stack'

before(startStack)
after(stopStack)

for (const [name, configs] of [['plain AI reply', []], ['AI sales agent', [agent]]] as const) {
  test(`${name}: a model that is too slow is asked again in the next run`, async () => {
    const now = new Date().toISOString()
    tables.ai_agent_configs = [...configs]
    const job: Row = { id: name, user_id: USER, instance_id: NUMBER, kind: 'ai_reply', status: 'pending', attempts: 0, run_at: now, payload: { from: '201000000000', message: 'When do you open?', contact_id: CONTACT, queued_at: now } }
    tables.bot_scheduled_jobs = [job]
    sent.length = 0
    const runner = await import('../../lib/bot-jobs-runner')
    model.slow = true
    await runner.processDueBotJobs({ budgetMs: configs.length ? 8000 : 4000 })
    assert.deepEqual([job.status, job.attempts, sent.length], ['pending', 1, 0])
    model.slow = false
    job.run_at = now
    await runner.processDueBotJobs()
    assert.equal(job.status, 'done')
    assert.equal(sent.length, 1)
    assert.match(sent[0], /We open at 9\./)
  })
}
