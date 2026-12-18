import { AppShell } from '@/components/app/app-shell'
import { AdminOrders } from '@/components/app/admin-orders'

export const metadata = { title: 'Orders — WebSolutions' }

export default function AdminOrdersPage() {
  return (
    <AppShell role="admin">
      <AdminOrders />
    </AppShell>
  )
}
