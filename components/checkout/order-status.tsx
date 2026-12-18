'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check, Clock, Download } from 'lucide-react'
import { apiDownload, apiRequest, streamServerEvents } from '@/lib/api-client'
import { formatINR } from '@/lib/sample-data'

type Order = {
  id: string
  item: string
  amount: number
  status: string
  paymentStatus: string
  templateId: string | null
  downloadAvailable: boolean
  createdAt: string
}

export function OrderStatus() {
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id')
    const sessionId = new URLSearchParams(window.location.search).get('session_id')
    if (!id) {
      setError('No order was specified.')
      return
    }
    const orderId = id
    let active = true
    const controller = new AbortController()
    let retryTimer: number | undefined

    async function fetchOrder() {
      const current = await apiRequest<Order>(`/orders/${encodeURIComponent(orderId)}`)
      if (active) setOrder(current)
      return current
    }

    async function loadOrder() {
      try {
        for (let attempt = 0; attempt < (sessionId ? 8 : 1); attempt += 1) {
          const current = await fetchOrder()
          if (!active) return
          if (!sessionId || current.status === 'Completed' || attempt === 7) return
          await new Promise((resolve) => window.setTimeout(resolve, 1500))
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load order.')
      }
    }

    async function connect() {
      while (active) {
        try {
          await streamServerEvents((event) => {
            if (event.type === 'order_paid' && event.orderId === orderId) {
              void fetchOrder().catch((reason: unknown) => {
                if (active) setError(reason instanceof Error ? reason.message : 'Could not refresh the payment status.')
              })
            }
          }, controller.signal)
          if (active) throw new Error('The payment update connection closed.')
        } catch (reason) {
          if (!active) return
          console.error('Live payment updates disconnected.', reason)
          await new Promise<void>((resolve) => {
            retryTimer = window.setTimeout(resolve, 2000)
          })
        }
      }
    }

    void loadOrder()
    void connect()
    return () => {
      active = false
      controller.abort()
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    }
  }, [])

  async function download() {
    if (!order) return
    setError('')
    setDownloading(true)
    try {
      if (!order.templateId) throw new Error('This order does not include a template download.')
      const { blob: file, filename } = await apiDownload(`/templates/${encodeURIComponent(order.templateId)}/download`)
      const url = URL.createObjectURL(file)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename ?? `${order.templateId}.zip`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Download failed.')
    } finally {
      setDownloading(false)
    }
  }

  const isPending = order?.status !== 'Completed'

  return (
    <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
      <span className={`mx-auto flex size-16 items-center justify-center rounded-full ${isPending ? 'bg-amber-100 text-amber-700' : 'bg-success text-white'}`}>
        {isPending ? <Clock className="size-8" aria-hidden="true" /> : <Check className="size-8" strokeWidth={3} aria-hidden="true" />}
      </span>
      <h1 className="mt-5 text-2xl font-bold tracking-tight">{isPending ? 'Order Placed' : 'Order Complete'}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {isPending ? 'Your order is saved and waiting for payment processing.' : 'Your order has been completed.'}
      </p>

      {error && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-left text-sm text-destructive">{error}</p>}

      {order && (
        <dl className="mt-6 flex flex-col gap-3 rounded-xl bg-muted p-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Order ID</dt>
            <dd className="font-semibold">{order.id}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Item</dt>
            <dd className="font-semibold">{order.item}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Status</dt>
            <dd className="font-semibold">{order.paymentStatus}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-semibold">{formatINR(order.amount)}</dd>
          </div>
        </dl>
      )}

      {['Free', 'Paid'].includes(order?.paymentStatus ?? '') && order?.downloadAvailable && (
        <button
          type="button"
          disabled={downloading}
          onClick={download}
          className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-primary text-sm font-semibold text-primary disabled:opacity-60"
        >
          <Download className="size-4" aria-hidden="true" />
          {downloading ? 'Preparing download…' : 'Download template'}
        </button>
      )}

      <div className="mt-6 flex flex-col gap-3">
        <Link
          href="/dashboard"
          className="h-11 rounded-lg bg-primary text-sm font-semibold leading-[2.75rem] text-primary-foreground hover:bg-primary/90"
        >
          View My Purchases
        </Link>
        <Link
          href="/"
          className="h-11 rounded-lg border border-border text-sm font-semibold leading-[2.75rem] hover:bg-muted"
        >
          Go to Home
        </Link>
      </div>
    </div>
  )
}
