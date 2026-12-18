'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Bell, MessageSquare, ShoppingBag } from 'lucide-react'
import { PageHeading } from '@/components/shared/ui-bits'
import { apiRequest } from '@/lib/api-client'

type Purchase = {
  id: string
  item: string
  status: string
  createdAt: string
}

type Conversation = {
  id: string
  name: string
  preview: string
  unread: number
}

type Notification = {
  id: string
  title: string
  detail: string
  href: string
  icon: 'order' | 'message'
  date?: string
}

export function Notifications() {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      apiRequest<Purchase[]>('/orders'),
      apiRequest<Conversation[]>('/conversations'),
    ])
      .then(([orders, conversations]) => {
        const orderNotifications = orders.map((order) => ({
          id: `order-${order.id}`,
          title: `Order ${order.status}`,
          detail: order.item,
          href: `/order-confirmation?id=${encodeURIComponent(order.id)}`,
          icon: 'order' as const,
          date: order.createdAt,
        }))
        const messageNotifications = conversations
          .filter((conversation) => conversation.unread > 0)
          .map((conversation) => ({
            id: `message-${conversation.id}`,
            title: `${conversation.unread} unread ${conversation.unread === 1 ? 'message' : 'messages'} from ${conversation.name}`,
            detail: conversation.preview || 'Open your conversation.',
            href: `/messages?contact=${encodeURIComponent(conversation.id)}`,
            icon: 'message' as const,
          }))
        setNotifications([...messageNotifications, ...orderNotifications])
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not load notifications.')
      })
      .finally(() => setLoading(false))
  }, [])

  return (
    <>
      <PageHeading title="Notifications" description="Recent account activity and unread messages." />
      {error && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading notifications…</p>
      ) : (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {notifications.map((notification) => {
              const Icon = notification.icon === 'order' ? ShoppingBag : MessageSquare
              return (
                <li key={notification.id}>
                  <Link href={notification.href} className="flex gap-4 p-5 hover:bg-muted/60">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{notification.title}</span>
                      <span className="mt-1 block text-sm text-muted-foreground">{notification.detail}</span>
                      {notification.date && (
                        <time className="mt-2 block text-xs text-muted-foreground" dateTime={notification.date}>
                          {new Date(notification.date).toLocaleDateString()}
                        </time>
                      )}
                    </span>
                  </Link>
                </li>
              )
            })}
            {notifications.length === 0 && (
              <li className="p-10 text-center">
                <Bell className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
                <p className="mt-3 font-medium">You’re all caught up.</p>
                <p className="mt-1 text-sm text-muted-foreground">New order updates and unread messages will appear here.</p>
              </li>
            )}
          </ul>
        </section>
      )}
    </>
  )
}
