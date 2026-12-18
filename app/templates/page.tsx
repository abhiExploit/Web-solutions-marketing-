import { Suspense } from 'react'
import { TemplatesPageContent } from '@/components/templates/templates-page-content'

export const metadata = { title: 'Website Templates — WebSolutions' }

export default function TemplatesPage() {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Loading templates…</p>}>
      <TemplatesPageContent />
    </Suspense>
  )
}
