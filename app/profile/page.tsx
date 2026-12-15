import { AppShell } from '@/components/app/app-shell'
import { ProfileSettings } from '@/components/app/profile-settings'

export const metadata = { title: 'Your Profile — WebSolutions' }

export default function ProfilePage() {
  return (
    <AppShell role="user">
      <ProfileSettings profileOnly />
    </AppShell>
  )
}
