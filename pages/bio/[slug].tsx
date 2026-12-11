// Public link-in-bio page: waabek.com/bio/<slug> (CRM → Landing pages). /l/<code> is the short-link redirect.
import { PublicLanding, publicLandingProps } from '@/components/journeys/landing/PublicLanding'

export const getServerSideProps = publicLandingProps('bio')
export default PublicLanding
