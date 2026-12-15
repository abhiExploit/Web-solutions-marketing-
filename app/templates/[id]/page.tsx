import { SiteHeader } from '@/components/site/site-header'
import { TemplateDetailLookup } from '@/components/templates/template-detail-lookup'
import { sampleTemplates } from '@/lib/sample-data'

export function generateStaticParams() {
  return sampleTemplates.map((template) => ({ id: template.id }))
}

export default async function TemplateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  return (
    <>
      <SiteHeader tone="light" />
      <main>
        <TemplateDetailLookup id={id} />
      </main>
    </>
  )
}
