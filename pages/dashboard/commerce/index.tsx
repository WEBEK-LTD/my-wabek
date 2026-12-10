// /dashboard/commerce → the orders list.
import type { GetServerSideProps } from 'next'

export const getServerSideProps: GetServerSideProps = async () => ({ redirect: { destination: '/dashboard/commerce/orders', permanent: false } })

export default function CommerceIndex() { return null }
