// Customer portal — token helpers (server only: Node crypto).
import { createHash, randomBytes } from 'crypto'

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')
export const newPortalToken = () => `wbp_${randomBytes(32).toString('base64url')}`
