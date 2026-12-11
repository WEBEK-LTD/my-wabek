// Service worker — opens the side panel from the toolbar button and keeps
// the open chat of each WhatsApp Web tab in session storage for the panel.
import { CHAT_KEY, type Msg } from './messages'

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})

chrome.runtime.onMessage.addListener((msg: Msg, sender) => {
  if (msg.type === 'chat' && sender.tab?.id !== undefined) {
    chrome.storage.session.set({ [CHAT_KEY(sender.tab.id)]: msg.chat })
  }
})

chrome.tabs.onRemoved.addListener(tabId => { chrome.storage.session.remove(CHAT_KEY(tabId)) })
