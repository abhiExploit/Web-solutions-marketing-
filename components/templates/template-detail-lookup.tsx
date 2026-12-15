'use client'

import { useEffect, useState } from 'react'
import { TemplatePreview } from '@/components/templates/template-preview'
import { apiRequest } from '@/lib/api-client'
import type { Template } from '@/lib/sample-data'

export function TemplateDetailLookup({ id }: { id: string }) {
  const [template, setTemplate] = useState<Template | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest<Template>(`/templates/${encodeURIComponent(id)}`)
      .then(setTemplate)
      .catch(async (reason: unknown) => {
        try {
          const ownTemplate = await apiRequest<Template>(`/seller/templates/${encodeURIComponent(id)}`)
          setTemplate(ownTemplate)
        } catch {
          setError(reason instanceof Error ? reason.message : 'Could not load template.')
        }
      })
  }, [id])

  if (error) return <p role="alert" className="mx-auto max-w-7xl px-4 py-10 text-sm text-destructive">{error}</p>
  if (!template) return <p className="mx-auto max-w-7xl px-4 py-10 text-sm text-muted-foreground">Loading template…</p>
  return <TemplatePreview template={template} />
}
