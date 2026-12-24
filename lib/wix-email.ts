/** The sign-in name of an account made by the Wix app (lib/wix-auth.ts): no mailbox behind it. */
export const isPlaceholderEmail = (email: unknown) => /@wix\.waabek\.com$/i.test(String(email ?? '').trim())
