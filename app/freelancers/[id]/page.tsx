import { notFound } from 'next/navigation'
import { FreelancerProfile } from '@/components/freelancers/freelancer-profile'
import { SiteHeader } from '@/components/site/site-header'
import { apiUrl } from '@/lib/api-client'
import type { Freelancer } from '@/lib/sample-data'

export default async function FreelancerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const response = await fetch(apiUrl(`/freelancers/${encodeURIComponent(id)}`), {
    cache: 'no-store',
  })

  if (response.status === 404) notFound()
  if (!response.ok) {
    throw new Error(`Could not load freelancer profile (${response.status}).`)
  }

  const freelancer = await response.json() as Freelancer

  return (
    <>
      <SiteHeader tone="light" />
      <main>
        <FreelancerProfile key={freelancer.id} freelancer={freelancer} />
      </main>
    </>
  )
}
