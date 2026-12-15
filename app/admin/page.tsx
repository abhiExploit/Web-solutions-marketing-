import { AppShell } from '@/components/app/app-shell'
import { AdminDashboard } from '@/components/app/admin-dashboard'

export const metadata = { title: 'Admin Dashboard — WebSolutions' }

export default function AdminPage() {
  return (
    <AppShell role="admin">
      <AdminDashboard />
    </AppShell>
  )
}
