'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PageHeading, StatCard, StatusBadge } from '@/components/shared/ui-bits'
import { apiRequest, getAuthUser, jsonBody, type AuthUser } from '@/lib/api-client'
import { formatPrice } from '@/lib/sample-data'

type Summary = {
  totalUsers: number
  totalTemplates: number
  totalOrders: number
  totalRevenue: number
  databaseAnalysis?: {
    recordCounts: Record<string, number>
    statistics: Record<string, number>
  }
}

type AdminOrder = {
  id: string
  customer: string
  item: string
  amount: number
  status: string
}

type AdminTemplate = {
  id: string
  name: string
  seller: string
  category: string
  status: string
}

type AdminUser = {
  id: string
  name: string
  email: string
  role: 'user' | 'admin'
  createdAt: string
}

export function AdminDashboard() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [templates, setTemplates] = useState<AdminTemplate[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [admin, setAdmin] = useState<AuthUser | null>(null)
  const [error, setError] = useState('')

  async function load() {
    const [stats, recentOrders, listings, accounts] = await Promise.all([
      apiRequest<Summary>('/admin/summary'),
      apiRequest<AdminOrder[]>('/admin/orders'),
      apiRequest<AdminTemplate[]>('/admin/templates'),
      apiRequest<AdminUser[]>('/admin/users'),
    ])
    setSummary(stats)
    setOrders(recentOrders)
    setTemplates(listings)
    setUsers(accounts)
  }

  useEffect(() => {
    setAdmin(getAuthUser())
    load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load admin data.'))
  }, [])

  async function moderate(id: string, status: 'Published' | 'Rejected') {
    setError('')
    try {
      await apiRequest(`/admin/templates/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ status }),
      })
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not moderate template.')
    }
  }

  async function changeRole(id: string, role: AdminUser['role']) {
    setError('')
    try {
      await apiRequest(`/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ role }),
      })
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update this account.')
    }
  }

  if (error && !summary) {
    return <p role="alert" className="rounded-lg bg-destructive/10 p-4 text-sm text-destructive">{error}</p>
  }
  if (!summary) return <p className="text-sm text-muted-foreground">Loading admin dashboard…</p>

  return (
    <>
      <PageHeading title="Admin Dashboard" description="Overview of platform activity." />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <p className="text-sm">
          Signed in as <span className="font-semibold">{admin?.name ?? 'Admin'}</span>
          {admin?.email && <span className="text-muted-foreground"> · {admin.email}</span>}
        </p>
        <Link href="/seller/upload" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
          Add template
        </Link>
      </div>
      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard value={String(summary.totalUsers)} label="Total Users" />
        <StatCard value={String(summary.totalTemplates)} label="Total Templates" />
        <StatCard value={String(summary.totalOrders)} label="Total Orders" />
        <StatCard value={formatPrice(summary.totalRevenue)} label="Total Revenue" />
      </div>

      {admin?.email.toLowerCase() === 'abhilash6480@gmail.com' && summary.databaseAnalysis && (
        <section className="mt-8 rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold">Database analysis</h2>
          <p className="mt-1 text-sm text-muted-foreground">Record counts and basic statistics across the application’s data tables.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(summary.databaseAnalysis.recordCounts).map(([table, count]) => (
              <div key={table} className="rounded-lg bg-muted/60 p-3">
                <p className="text-xs capitalize text-muted-foreground">{table.replace(/([A-Z])/g, ' $1')}</p>
                <p className="mt-1 text-xl font-semibold">{count}</p>
              </div>
            ))}
            {Object.entries(summary.databaseAnalysis.statistics).map(([stat, count]) => (
              <div key={stat} className="rounded-lg border border-border p-3">
                <p className="text-xs capitalize text-muted-foreground">{stat.replace(/([A-Z])/g, ' $1')}</p>
                <p className="mt-1 text-xl font-semibold">{count}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section id="templates" className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
        <h2 className="px-5 py-4 font-semibold">Template Reviews</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Template</th>
                <th scope="col" className="px-5 py-3 font-medium">Seller</th>
                <th scope="col" className="px-5 py-3 font-medium">Category</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Status / Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {templates.map((template) => (
                <tr key={template.id}>
                  <td className="px-5 py-3 font-medium">{template.name}</td>
                  <td className="whitespace-nowrap px-5 py-3">{template.seller}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{template.category}</td>
                  <td className="px-5 py-3 text-right">
                    {template.status === 'Pending' ? (
                      <div className="inline-flex items-center gap-2">
                        <button type="button" onClick={() => void moderate(template.id, 'Published')} className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">Approve</button>
                        <button type="button" onClick={() => void moderate(template.id, 'Rejected')} className="rounded-md border border-border px-2.5 py-1 text-xs font-semibold">Reject</button>
                      </div>
                    ) : <StatusBadge status={template.status} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="users" className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
        <h2 className="px-5 py-4 font-semibold">User management</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Name</th>
                <th scope="col" className="px-5 py-3 font-medium">Email</th>
                <th scope="col" className="px-5 py-3 font-medium">Joined</th>
                <th scope="col" className="px-5 py-3 font-medium">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((user) => (
                <tr key={user.id}>
                  <td className="px-5 py-3 font-medium">{user.name}</td>
                  <td className="px-5 py-3 text-muted-foreground">{user.email}</td>
                  <td className="px-5 py-3 text-muted-foreground">{new Date(user.createdAt).toLocaleDateString()}</td>
                  <td className="px-5 py-3">
                    <label className="sr-only" htmlFor={`role-${user.id}`}>Role for {user.email}</label>
                    <select id={`role-${user.id}`} value={user.role} onChange={(event) => {
                      const role = event.target.value
                      if (role === 'user' || role === 'admin') void changeRole(user.id, role)
                    }} className="rounded-md border border-input bg-background px-2 py-1.5">
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                </tr>
              ))}
              {users.length === 0 && <tr><td colSpan={4} className="px-5 py-6 text-center text-muted-foreground">No accounts found.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section id="orders" className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
        <h2 className="px-5 py-4 font-semibold">Recent Orders</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Order ID</th>
                <th scope="col" className="px-5 py-3 font-medium">Customer</th>
                <th scope="col" className="px-5 py-3 font-medium">Template</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Amount</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orders.map((order) => (
                <tr key={order.id}>
                  <td className="px-5 py-3 font-medium">{order.id}</td>
                  <td className="whitespace-nowrap px-5 py-3">{order.customer}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{order.item}</td>
                  <td className="px-5 py-3 text-right font-semibold">{formatPrice(order.amount)}</td>
                  <td className="px-5 py-3 text-right"><StatusBadge status={order.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
