// Small JSON files in the app's documents: for data too large for the
// Keychain / Keystore (its values are limited to about 2 KB).
import { Platform } from 'react-native'
import { Directory, File, Paths } from 'expo-file-system'

/** The browser build (previews) has no files: nothing is kept there. */
const off = Platform.OS === 'web'
const file = (name: string) => new File(Paths.document, name)

export function readJson<T>(name: string, fallback: T): T {
  if (off) return fallback
  try { const f = file(name); return f.exists ? (JSON.parse(f.textSync()) as T) : fallback } catch { return fallback }
}

export function writeJson(name: string, v: unknown): void {
  if (off) return
  try { const f = file(name); if (!f.exists) f.create(); f.write(JSON.stringify(v)) } catch { /* storage full: the in-memory state still works */ }
}

export function removeFile(name: string): void {
  if (off) return
  try { const f = file(name); if (f.exists) f.delete() } catch { /* already gone */ }
}

export function fileNames(prefix: string): string[] {
  if (off) return []
  try { return new Directory(Paths.document).list().map(f => f.name).filter(n => n.startsWith(prefix)) } catch { return [] }
}
