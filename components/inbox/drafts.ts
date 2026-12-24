// What an agent is composing belongs to one conversation: the text, reply or note, the
// attachment, and everything still running for it (upload, translation, suggestion, send).
// The inbox shows the draft of the open conversation; async code keeps the key it started with.

export interface Attachment { file: File; previewUrl: string | null; type: string; caption: string }

export interface Draft {
  text: string
  mode: 'reply' | 'note'
  /** Email the customer has not answered yet. */
  subject: string
  attachment: Attachment | null
  /** Number the agent picked because the conversation's own one cannot send. */
  fromId: string | null
  sending: boolean
  /** The file on its way to the customer. Removing its card while it uploads stops it. */
  uploading: File | null
  /** Of that upload, in percent. */
  progress: number
  savingNote: boolean
  suggestion: string | null
  suggesting: boolean
  /** Refused as outside the 24-hour window: "<number>:<the customer's last message then>". A newer message lifts it. */
  refused: string | null
}

export const EMPTY_DRAFT: Draft = {
  text: '', mode: 'reply', subject: '', attachment: null, fromId: null, sending: false, uploading: null, progress: 0,
  savingNote: false, suggestion: null, suggesting: false, refused: null,
}

export interface DraftStore { read: (key: string) => string | null; write: (key: string, value: string | null) => void }

/** sessionStorage of this tab, per signed-in person. Blocked or full storage only costs the draft after a reload. */
export function sessionStore(person: () => string | undefined): DraftStore {
  const name = (key: string) => `inbox_draft:${person()}:${key}`
  return {
    read: key => { try { return person() ? sessionStorage.getItem(name(key)) : null } catch { return null } },
    write: (key, value) => {
      try {
        if (!person()) return
        if (value === null) sessionStorage.removeItem(name(key))
        else sessionStorage.setItem(name(key), value)
      } catch {}
    },
  }
}

/** A thread started from a contact has no conversation yet: its key is the contact. */
export const convKey = (conv: { id?: string | null; contact_id?: string | null } | null | undefined): string =>
  conv ? conv.id || `new:${conv.contact_id}` : ''

/** Drafts per conversation for as long as the page is open; the text (reply or note) also survives a reload. */
export function createDrafts(changed: () => void, store: DraftStore) {
  const drafts = new Map<string, Draft>()
  // A started thread gets its conversation id while something may still run under the old key.
  const moved = new Map<string, string>()
  const real = (key: string) => moved.get(key) || key

  const stored = (key: string): Partial<Draft> => {
    try {
      const v = JSON.parse(store.read(key) || 'null')
      // The mode comes back with the text: a note must never return as a reply to the customer.
      return v && typeof v.text === 'string' ? { text: v.text, mode: v.mode === 'note' ? 'note' : 'reply', subject: typeof v.subject === 'string' ? v.subject : '' } : {}
    } catch { return {} }
  }
  const get = (key: string): Draft => {
    if (!key) return EMPTY_DRAFT
    const k = real(key)
    let d = drafts.get(k)
    if (!d) { d = { ...EMPTY_DRAFT, ...stored(k) }; drafts.set(k, d) }
    return d
  }
  const put = (k: string, d: Draft) => {
    drafts.set(k, d)
    store.write(k, d.text.trim() || d.subject.trim() ? JSON.stringify({ text: d.text, mode: d.mode, ...(d.subject ? { subject: d.subject } : {}) }) : null)
    changed()
  }

  return {
    get,
    patch: (key: string, change: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => {
      if (!key) return
      const prev = get(key)
      put(real(key), { ...prev, ...(typeof change === 'function' ? change(prev) : change) })
    },
    /** The thread `from` is now conversation `to`: its draft and late results follow. */
    move: (from: string, to: string) => {
      if (real(from) === to) return
      const d = get(from), own = get(to)
      drafts.delete(real(from))
      store.write(real(from), null)
      moved.set(from, to)
      put(to, d.text.trim() ? d : { ...d, text: own.text, mode: own.mode })
    },
    same: (a: string, b: string) => !!a && real(a) === real(b),
  }
}

export type Drafts = ReturnType<typeof createDrafts>
