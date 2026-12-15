import { AuthLayout } from '@/components/auth/auth-layout'
import { OAuthCallback } from '@/components/auth/oauth-callback'

export const metadata = { title: 'Completing Sign-in — WebSolutions' }

export default function OAuthCallbackPage() {
  return (
    <AuthLayout>
      <OAuthCallback />
    </AuthLayout>
  )
}
