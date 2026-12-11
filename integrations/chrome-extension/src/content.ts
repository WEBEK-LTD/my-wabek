// Content script on web.whatsapp.com — watches which chat is open (name +
// number only) and inserts reply text on request. Never sends anything.
import { readOpenChat, insertText, type OpenChat } from './wa-selectors'
import type { Msg } from './messages'

let last = ''

function report() {
  const chat: OpenChat | null = readOpenChat()
  const key = JSON.stringify(chat)
  if (key === last) return
  last = key
  chrome.runtime.sendMessage({ type: 'chat', chat } satisfies Msg).catch(() => { /* panel closed */ })
}

let timer: number | undefined
const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(report, 400) }

// Only attribute / child changes of the app shell; the callback just re-reads the header.
new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true })
window.addEventListener('focus', schedule)
schedule()

chrome.runtime.onMessage.addListener((msg: Msg, _sender, reply) => {
  if (msg.type === 'get_chat') { last = ''; reply(readOpenChat()); return }
  if (msg.type === 'insert') { reply({ ok: insertText(String(msg.text || '')) }); return }
})
