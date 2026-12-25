// The short link of one campaign recipient (linksForContact in lib/link-safety.ts).
import type { GetServerSideProps } from 'next'
import { ShortLinkPage } from '@/components/marketing/ShortLinkPage'
import { shortLinkProps } from '@/lib/short-link'

export default ShortLinkPage
export const getServerSideProps: GetServerSideProps = async (context) => shortLinkProps(context)
