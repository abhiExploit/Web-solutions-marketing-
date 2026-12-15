import { AppShell } from '@/components/app/app-shell'
import { PageHeading } from '@/components/shared/ui-bits'
import { PurchasesList } from '@/components/app/purchases-list'

export const metadata = { title: 'My Purchases — WebSolutions' }

export default function OrdersPage() {
  return (
    <AppShell role="user">
      <PageHeading title="My Purchases" description="Review your recent template orders." />
      <PurchasesList />
    </AppShell>
  )
}
