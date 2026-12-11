// Call languages and provider voices (pure).
//
// The bot listens and speaks in the number's language. Arabic has three
// variants so speech recognition matches the caller's dialect (Egyptian,
// Gulf/UAE, Saudi) and the AI answers in that dialect; Turkish, English and
// French as usual.
//
// verify: voice names and recognition languages against the providers' lists —
//   Twilio <Say> voices        https://www.twilio.com/docs/voice/twiml/say/text-speech#available-voices-and-languages
//   Twilio <Gather> languages  https://www.twilio.com/docs/voice/twiml/gather#languagetags
//   Vonage talk / input        https://developer.vonage.com/en/voice/voice-api/concepts/text-to-speech
//                              https://developer.vonage.com/en/voice/voice-api/concepts/asr
//   Deepgram languages         https://developers.deepgram.com/docs/models-languages-overview
export const CALL_LANGUAGES = ['ar-EG', 'ar-AE', 'ar-SA', 'tr-TR', 'en-US', 'en-GB', 'fr-FR'] as const
export type CallLanguage = (typeof CALL_LANGUAGES)[number]
export type SpokenLang = 'en' | 'ar' | 'fr' | 'tr'

export const isCallLanguage = (v: unknown): v is CallLanguage => (CALL_LANGUAGES as readonly string[]).includes(String(v))
export const spokenLang = (l: string): SpokenLang => (l.startsWith('ar') ? 'ar' : l.startsWith('fr') ? 'fr' : l.startsWith('tr') ? 'tr' : 'en')

/** How the AI should speak: dialect / locale hint for the system prompt. */
export const DIALECT_HINT: Record<CallLanguage, string> = {
  'ar-EG': 'Egyptian Arabic (Masri), friendly and natural',
  'ar-AE': 'Gulf Arabic (Khaleeji, UAE), polite and natural',
  'ar-SA': 'Saudi Arabic (Najdi/Hejazi everyday speech), polite and natural',
  'tr-TR': 'Turkish (Türkiye), polite',
  'en-US': 'American English',
  'en-GB': 'British English',
  'fr-FR': 'French (France), polite "vous"',
}

export interface VoiceOption { id: string; sayLanguage: string; gender: 'f' | 'm'; neural: boolean }

/** Twilio <Say> voices per call language; the first one is the default. */
export const TWILIO_VOICES: Record<CallLanguage, VoiceOption[]> = {
  'ar-EG': [
    { id: 'Google.ar-XA-Wavenet-A', sayLanguage: 'ar-XA', gender: 'f', neural: true },
    { id: 'Google.ar-XA-Wavenet-B', sayLanguage: 'ar-XA', gender: 'm', neural: true },
    { id: 'Polly.Zeina', sayLanguage: 'arb', gender: 'f', neural: false },
  ],
  'ar-AE': [
    { id: 'Polly.Hala-Neural', sayLanguage: 'ar-AE', gender: 'f', neural: true },
    { id: 'Polly.Zayd-Neural', sayLanguage: 'ar-AE', gender: 'm', neural: true },
    { id: 'Google.ar-XA-Wavenet-A', sayLanguage: 'ar-XA', gender: 'f', neural: true },
  ],
  'ar-SA': [
    { id: 'Polly.Hala-Neural', sayLanguage: 'ar-AE', gender: 'f', neural: true },
    { id: 'Polly.Zayd-Neural', sayLanguage: 'ar-AE', gender: 'm', neural: true },
    { id: 'Google.ar-XA-Wavenet-B', sayLanguage: 'ar-XA', gender: 'm', neural: true },
  ],
  'tr-TR': [
    { id: 'Polly.Burcu-Neural', sayLanguage: 'tr-TR', gender: 'f', neural: true },
    { id: 'Google.tr-TR-Wavenet-B', sayLanguage: 'tr-TR', gender: 'm', neural: true },
    { id: 'Polly.Filiz', sayLanguage: 'tr-TR', gender: 'f', neural: false },
  ],
  'en-US': [
    { id: 'Polly.Joanna-Neural', sayLanguage: 'en-US', gender: 'f', neural: true },
    { id: 'Polly.Matthew-Neural', sayLanguage: 'en-US', gender: 'm', neural: true },
    { id: 'Google.en-US-Neural2-F', sayLanguage: 'en-US', gender: 'f', neural: true },
  ],
  'en-GB': [
    { id: 'Polly.Amy-Neural', sayLanguage: 'en-GB', gender: 'f', neural: true },
    { id: 'Polly.Brian-Neural', sayLanguage: 'en-GB', gender: 'm', neural: true },
  ],
  'fr-FR': [
    { id: 'Polly.Lea-Neural', sayLanguage: 'fr-FR', gender: 'f', neural: true },
    { id: 'Polly.Remi-Neural', sayLanguage: 'fr-FR', gender: 'm', neural: true },
    { id: 'Google.fr-FR-Neural2-A', sayLanguage: 'fr-FR', gender: 'f', neural: true },
  ],
}

/** The voice in force for a number (unknown/foreign voice ids fall back to the default). */
export function twilioVoice(lang: CallLanguage, voice: string | null | undefined): VoiceOption {
  const list = TWILIO_VOICES[lang] || TWILIO_VOICES['en-US']
  return list.find(v => v.id === voice) || list[0]
}

/** Vonage talk action: language code + style per call language. verify: style numbers per language. */
export const VONAGE_TALK: Record<CallLanguage, { language: string; style: number }> = {
  'ar-EG': { language: 'ar', style: 0 },
  'ar-AE': { language: 'ar', style: 0 },
  'ar-SA': { language: 'ar', style: 0 },
  'tr-TR': { language: 'tr-TR', style: 0 },
  'en-US': { language: 'en-US', style: 0 },
  'en-GB': { language: 'en-GB', style: 0 },
  'fr-FR': { language: 'fr-FR', style: 0 },
}

/** Deepgram streaming language for the real-time service. verify: Arabic dialect support per model. */
export const DEEPGRAM_LANGUAGE: Record<CallLanguage, string> = {
  'ar-EG': 'ar', 'ar-AE': 'ar', 'ar-SA': 'ar', 'tr-TR': 'tr', 'en-US': 'en-US', 'en-GB': 'en-GB', 'fr-FR': 'fr',
}
