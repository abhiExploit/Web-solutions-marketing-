'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { StatusBadge } from '@/components/shared/ui-bits'
import { apiRequest } from '@/lib/api-client'
import { formatPrice } from '@/lib/sample-data'

type Purchase = {
  id: string
  item: string
  amount: number
  status: string
  paymentStatus: string
  createdAt: string
}

export function PurchasesList() {
  const [orders, setOrders] = useState<Purchase[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest<Purchase[]>('/orders')
      .then(setOrders)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load purchases.'))
  }, [])

  if (error) return <p role="alert" className="rounded-lg bg-destructive/10 p-4 text-sm text-destructive">{error}</p>

  return (
    <section className="rounded-xl border border-border bg-card">
      <ul className="divide-y divide-border">
        {orders.map((order) => (
          <li key={order.id} className="flex flex-wrap items-center gap-4 p-5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{order.item}</p>
              <p className="mt-1 text-xs text-muted-foreground">{order.id} · {new Date(order.createdAt).toLocaleDateString()}</p>
            </div>
            <span className="font-semibold">{formatPrice(order.amount)}</span>
            <StatusBadge status={order.status} />
            <Link href={`/order-confirmation?id=${encodeURIComponent(order.id)}`} className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted">
              Details
            </Link>
          </li>
        ))}
        {orders.length === 0 && <li className="p-10 text-center text-sm text-muted-foreground">You have no purchases yet.</li>}
      </ul>
    </section>
  )
}
