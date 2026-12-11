// Public landing page: waabek.com/p/<slug> (CRM → Landing pages).
import { PublicLanding, publicLandingProps } from '@/components/journeys/landing/PublicLanding'

export const getServerSideProps = publicLandingProps('landing')
export default PublicLanding
