// Public landing page: waabek.com/p/<slug> (CRM → Landing pages).
import type { GetServerSideProps } from 'next'
import { PublicLanding, type PublicProps } from '@/components/journeys/landing/PublicLanding'
import { landingServerProps } from '@/lib/journeys/landing-ssr'

export const getServerSideProps: GetServerSideProps<PublicProps> = ctx => landingServerProps('landing', ctx)
export default PublicLanding
