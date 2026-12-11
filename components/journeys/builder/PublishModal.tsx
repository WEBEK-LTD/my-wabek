// Publish dialog: what blocks publishing (click to jump to the step), warnings, a version note.
import { useEffect, useState } from 'react'
import { ExclamationCircleIcon, ExclamationTriangleIcon, RocketLaunchIcon, CheckCircleIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import type { GraphCheck } from '@/lib/journeys/graph'
import type { JGraph } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/builder'
import nodeMsgs from '@/locales/dashboard/journeys/nodes'
import { typeLabel, type NodeKey } from '../nodeMeta'

export function PublishModal({ open, onClose, check, graph, loading, isUpdate, onSelectNode, onPublish }: {
  open: boolean; onClose: () => void; check: GraphCheck; graph: JGraph; loading: boolean; isUpdate: boolean
  onSelectNode: (id: string) => void; onPublish: (note: string) => void
}) {
  const { t } = useT(messages)
  const { t: tn, lang } = useT(nodeMsgs)
  const [note, setNote] = useState('')
  useEffect(() => { if (open) setNote('') }, [open])
  const label = (id?: string) => { const n = graph.nodes.find(x => x.id === id); return n ? n.label || typeLabel(n.type, tn, lang) : '' }
  const msg = (prefix: 'err' | 'warn', code: string) => { const k = `${prefix}_${code}` as NodeKey; const s = tn(k); return s === k ? code : s }
  const blocked = check.errors.length > 0
  return (
    <Modal open={open} onClose={onClose} icon={RocketLaunchIcon} size="md"
      title={isUpdate ? t('publish_changes') : t('publish')}
      description={isUpdate ? t('publish_update_desc') : t('publish_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button icon={RocketLaunchIcon} loading={loading} disabled={blocked} onClick={() => onPublish(note)}>{isUpdate ? t('publish_changes') : t('publish')}</Button></>}>
      <div className="space-y-4">
        {blocked ? (
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-danger"><ExclamationCircleIcon className="h-4 w-4" aria-hidden="true" />{t('fix_before_publish', { n: check.errors.length })}</h3>
            <ul className="space-y-1.5">
              {check.errors.map((e, i) => (
                <li key={i}>
                  <button type="button" disabled={!e.nodeId} onClick={() => e.nodeId && onSelectNode(e.nodeId)} className="w-full rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-start text-xs text-danger enabled:hover:brightness-[0.98]">
                    {e.nodeId && <span className="font-semibold">{label(e.nodeId)} — </span>}{msg('err', e.code)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <p className="flex items-center gap-2 rounded-xl bg-success-bg px-3 py-2 text-xs text-success"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{t('ready_to_publish')}</p>
        )}
        {check.warnings.length > 0 && (
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('warnings', { n: check.warnings.length })}</h3>
            <ul className="space-y-1.5">
              {check.warnings.map((w, i) => (
                <li key={i}><button type="button" onClick={() => w.nodeId && onSelectNode(w.nodeId)} className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-start text-xs text-body hover:bg-surface-3">
                  {w.nodeId && <span className="font-semibold text-ink">{label(w.nodeId)} — </span>}{msg('warn', w.code)}
                </button></li>
              ))}
            </ul>
          </section>
        )}
        {!blocked && <Field label={t('version_note')} hint={t('version_note_hint')}><Input value={note} maxLength={300} dir="auto" onChange={e => setNote(e.target.value)} /></Field>}
      </div>
    </Modal>
  )
}
