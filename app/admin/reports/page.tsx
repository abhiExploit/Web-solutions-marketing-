import { AppShell } from '@/components/app/app-shell'
import { AdminReports } from '@/components/app/admin-reports'

export const metadata = { title: 'Reports — WebSolutions' }

export default function AdminReportsPage() {
  return (
    <AppShell role="admin">
      <AdminReports />
    </AppShell>
  )
}
