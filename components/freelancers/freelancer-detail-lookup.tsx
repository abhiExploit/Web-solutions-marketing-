'use client'

import { useEffect, useState } from 'react'
import { FreelancerProfile } from '@/components/freelancers/freelancer-profile'
import { apiRequest } from '@/lib/api-client'
import { sampleFreelancers, type Freelancer } from '@/lib/sample-data'

export function FreelancerDetailLookup({ id }: { id: string }) {
  const fallback = sampleFreelancers.find((freelancer) => freelancer.id === id) ?? null
  const [freelancer, setFreelancer] = useState<Freelancer | null>(fallback)
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest<Freelancer>(`/freelancers/${encodeURIComponent(id)}`)
      .then(setFreelancer)
      .catch((reason: unknown) => {
        if (!fallback) {
          setError(reason instanceof Error ? reason.message : 'Could not load this freelancer.')
        }
      })
  }, [fallback, id])

  if (error) {
    return <p role="alert" className="mx-auto max-w-5xl p-6 text-sm text-destructive">{error}</p>
  }
  if (!freelancer) {
    return <p className="mx-auto max-w-5xl p-6 text-sm text-muted-foreground">Loading freelancer…</p>
  }
  return <FreelancerProfile key={freelancer.id} freelancer={freelancer} />
}
