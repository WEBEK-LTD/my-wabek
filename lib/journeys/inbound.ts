// Inbound hook (webhook.ts / wa-web-events.ts call this just before the bots):
// a reply that a running journey is waiting for ("wait for reply") is claimed by
// that journey, so the automation / chatbot / AI bots do not also answer it.
export { handleJourneyReply } from './runtime'
