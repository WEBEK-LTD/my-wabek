// Server-only: picks, for each /features group, the first docs slug that
// exists in the docs manifest (see lib/marketing/pillars.ts). Imported from
// getServerSideProps only, so the manifest never reaches the client bundle.
import manifest from '@/content/docs/manifest.json'
import { FEATURE_GROUPS, type GroupDocs } from './pillars'

const SLUGS = new Set<string>(
  (manifest as { sections: { pages: { slug: string; file_ar?: string; file_en?: string }[] }[] }).sections
    .flatMap(s => s.pages)
    // A guide counts only when it exists in both docs languages.
    .filter(p => p.file_ar && p.file_en)
    .map(p => p.slug),
)

export function resolveGroupDocs(): GroupDocs {
  return Object.fromEntries(FEATURE_GROUPS.map(g => [g.id, g.docs.find(s => SLUGS.has(s)) || null]))
}
