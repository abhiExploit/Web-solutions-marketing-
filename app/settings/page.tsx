import { AppShell } from '@/components/app/app-shell'
import { ProfileSettings } from '@/components/app/profile-settings'

export const metadata = { title: 'Settings — WebSolutions' }

export default function SettingsPage() {
  return (
    <AppShell role="user">
      <ProfileSettings />
    </AppShell>
  )
}
