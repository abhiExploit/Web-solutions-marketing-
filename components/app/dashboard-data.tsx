'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { StatCard, PageHeading } from '@/components/shared/ui-bits'
import { TemplateCard } from '@/components/templates/template-card'
import { apiRequest } from '@/lib/api-client'
import { formatINR, type Template } from '@/lib/sample-data'

type Dashboard = {
  user: { name: string; email: string; role: 'user' | 'admin' }
  profile: { bio: string; location: string; avatarUrl: string } | null
  totalPurchases: number
  walletBalance: number
  messages: number
  recentlyViewed: Template[]
  uploadedTemplates: Array<Template & { status: string }>
  databaseAnalysis?: {
    recordCounts: Record<string, number>
    statistics: Record<string, number>
  }
}

export function DashboardData() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest<Dashboard>('/dashboard')
      .then(setData)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load dashboard.'))
  }, [])

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-border bg-card p-6">
        <p className="text-sm text-destructive">{error}</p>
        <Link href="/login" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">Log in</Link>
      </div>
    )
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading your dashboard…</p>

  return (
    <>
      <PageHeading
        title={`Welcome back, ${data.user.name.split(' ')[0]}!`}
        description="Here's what's happening with your account."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard value={String(data.totalPurchases)} label="Total Purchases" />
        <StatCard value={formatINR(data.walletBalance)} label="Wallet Balance" />
        <StatCard value={String(data.messages)} label="Unread Messages" />
      </div>
      <section className="mt-6 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-5">
        {data.profile?.avatarUrl ? (
          <img src={data.profile.avatarUrl} alt="" className="size-14 rounded-full object-cover" />
        ) : (
          <span aria-hidden="true" className="grid size-14 place-items-center rounded-full bg-primary/10 text-lg font-semibold text-primary">
            {data.user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{data.user.name}</h2>
          <p className="text-sm text-muted-foreground">{data.user.email}</p>
          {data.profile?.location && <p className="mt-1 text-sm text-muted-foreground">{data.profile.location}</p>}
          {data.profile?.bio && <p className="mt-2 max-w-2xl text-sm">{data.profile.bio}</p>}
        </div>
        <Link href="/profile" className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted">Edit profile</Link>
      </section>
      <section className="mt-8 rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">Your uploaded templates</h2>
          <Link href="/seller/templates" className="text-sm font-semibold text-primary hover:underline">Manage templates</Link>
        </div>
        <ul className="divide-y divide-border">
          {data.uploadedTemplates.map((template) => (
            <li key={template.id} className="flex items-center justify-between gap-4 py-3">
              <span className="font-medium">{template.name}</span>
              <span className="text-sm text-muted-foreground">{template.status}</span>
            </li>
          ))}
          {data.uploadedTemplates.length === 0 && <li className="py-3 text-sm text-muted-foreground">You haven’t uploaded any templates yet.</li>}
        </ul>
      </section>
      {data.user.role === 'admin' &&
        data.user.email.toLowerCase() === 'abhilash6480@gmail.com' &&
        data.databaseAnalysis && (
          <section className="mt-8 rounded-xl border border-border bg-card p-5">
            <h2 className="font-semibold">Database analysis</h2>
            <p className="mt-1 text-sm text-muted-foreground">Record counts and basic statistics across the application’s data tables.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(data.databaseAnalysis.recordCounts).map(([table, count]) => (
                <div key={table} className="rounded-lg bg-muted/60 p-3">
                  <p className="text-xs capitalize text-muted-foreground">{table.replace(/([A-Z])/g, ' $1')}</p>
                  <p className="mt-1 text-xl font-semibold">{count}</p>
                </div>
              ))}
              {Object.entries(data.databaseAnalysis.statistics).map(([stat, count]) => (
                <div key={stat} className="rounded-lg border border-border p-3">
                  <p className="text-xs capitalize text-muted-foreground">{stat.replace(/([A-Z])/g, ' $1')}</p>
                  <p className="mt-1 text-xl font-semibold">{count}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      <section className="mt-8 rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">Recently Viewed Templates</h2>
          <Link href="/templates" className="text-sm font-semibold text-primary hover:underline">View All</Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {data.recentlyViewed.map((template) => <TemplateCard key={template.id} template={template} compact />)}
        </div>
        {data.recentlyViewed.length === 0 && <p className="text-sm text-muted-foreground">No templates yet.</p>}
      </section>
    </>
  )
}
