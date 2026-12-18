import { AppShell } from '@/components/app/app-shell'
import { Notifications } from '@/components/app/notifications'

export const metadata = { title: 'Notifications — WebSolutions' }

export default function NotificationsPage() {
  return (
    <AppShell role="user">
      <Notifications />
    </AppShell>
  )
}
