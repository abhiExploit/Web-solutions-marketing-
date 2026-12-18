'use client'

import { useEffect, useState } from 'react'
import { PageHeading, StatusBadge } from '@/components/shared/ui-bits'
import { apiRequest } from '@/lib/api-client'
import { formatPrice } from '@/lib/sample-data'

type AdminOrder = {
  id: string
  customer: string
  item: string
  amount: number
  status: string
}

export function AdminOrders() {
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    apiRequest<AdminOrder[]>('/admin/orders')
      .then(setOrders)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load orders.'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <>
      <PageHeading title="Orders" description="Review all customer purchases placed on the platform." />
      {error && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading orders…</p>
      ) : (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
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
                {orders.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">No orders have been placed yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
