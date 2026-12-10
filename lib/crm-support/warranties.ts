// SCAFFOLD — warranties & maintenance (#80). Replaced by the feature implementation.

/** Send due warranty-expiry and maintenance reminders (cron). */
export async function runWarrantyReminders(_now: Date): Promise<{ warranties: number; maintenance: number }> {
  return { warranties: 0, maintenance: 0 }
}
