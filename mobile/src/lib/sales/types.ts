// Shapes shared by several screens of track M2.
export interface Seq {
  id: string; name: string; description: string | null; is_active: boolean; step_count: number; total_minutes: number
  counts: { active?: number; completed?: number; stopped?: number; failed?: number }
}
