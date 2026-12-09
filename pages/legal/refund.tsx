import { LegalDocumentPage } from '@/components/legal/LegalDocument'
import { withSeo } from '@/lib/seo/server'

// Text: lib/legal-content.ts (en) and lib/legal-content-{ar,fr,tr}.ts.
export default function RefundPage() {
  return <LegalDocumentPage id="refund" />
}

export const getServerSideProps = withSeo()
