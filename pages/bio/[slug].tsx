// Public link-in-bio page: waabek.com/bio/<slug> (CRM → Landing pages). /l/<code> is the short-link redirect.
import type { GetServerSideProps } from 'next'
import { PublicLanding, type PublicProps } from '@/components/journeys/landing/PublicLanding'
import { landingServerProps } from '@/lib/journeys/landing-ssr'

export const getServerSideProps: GetServerSideProps<PublicProps> = ctx => landingServerProps('bio', ctx)
export default PublicLanding
