import { AppShell } from '@/components/app/app-shell'
import { DashboardData } from '@/components/app/dashboard-data'

export const metadata = { title: 'Dashboard — WebSolutions' }

export default function DashboardPage() {
  return (
    <AppShell role="user">
      <DashboardData />
    </AppShell>
  )
}
