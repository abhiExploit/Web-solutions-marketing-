import { FreelancerDetailLookup } from '@/components/freelancers/freelancer-detail-lookup'
import { SiteHeader } from '@/components/site/site-header'
import { sampleFreelancers } from '@/lib/sample-data'

export function generateStaticParams() {
  return sampleFreelancers.map((freelancer) => ({ id: freelancer.id }))
}

export default async function FreelancerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  return (
    <>
      <SiteHeader tone="light" />
      <main>
        <FreelancerDetailLookup id={id} />
      </main>
    </>
  )
}
