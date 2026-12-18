'use client'

import { useSearchParams } from 'next/navigation'
import { SiteHeader } from '@/components/site/site-header'
import { TemplatesMarketplace } from '@/components/templates/templates-marketplace'

export function TemplatesPageContent() {
  const searchParams = useSearchParams()
  return (
    <>
      <SiteHeader tone="light" />
      <main>
        <TemplatesMarketplace initialQuery={searchParams.get('q') ?? ''} />
      </main>
    </>
  )
}
