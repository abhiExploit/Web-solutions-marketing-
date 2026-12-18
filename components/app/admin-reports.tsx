'use client'

import { useEffect, useState } from 'react'
import { PageHeading, StatCard } from '@/components/shared/ui-bits'
import { apiRequest } from '@/lib/api-client'
import { formatPrice } from '@/lib/sample-data'

type Summary = {
  totalUsers: number
  totalTemplates: number
  totalOrders: number
  totalRevenue: number
}

export function AdminReports() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest<Summary>('/admin/summary')
      .then(setSummary)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load the report.'))
  }, [])

  return (
    <>
      <PageHeading title="Reports" description="A current snapshot of platform activity and revenue." />
      {error && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {!summary && !error && <p className="text-sm text-muted-foreground">Loading report…</p>}
      {summary && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard value={String(summary.totalUsers)} label="Total Users" />
            <StatCard value={String(summary.totalTemplates)} label="Total Templates" />
            <StatCard value={String(summary.totalOrders)} label="Total Orders" />
            <StatCard value={formatPrice(summary.totalRevenue)} label="Total Revenue" />
          </div>
          <section className="mt-6 rounded-xl border border-border bg-card p-5">
            <h2 className="font-semibold">Report summary</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The platform currently has {summary.totalUsers} users, {summary.totalTemplates} templates,
              {' '}{summary.totalOrders} orders, and {formatPrice(summary.totalRevenue)} in recorded revenue.
            </p>
          </section>
        </>
      )}
    </>
  )
}
