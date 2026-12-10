// SCAFFOLD — contact file library (#79). Replaced by the feature implementation.

/** Link a media file received in chat to the contact's file library (best-effort, never throws). */
export async function recordChatMedia(_p: {
  ownerId: string; contactId: string; messageId: string; url: string; mimeType: string | null; filename: string | null
}): Promise<void> { /* scaffold */ }
