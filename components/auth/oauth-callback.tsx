'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiRequest, jsonBody, setAuthUser } from '@/lib/api-client'

export function OAuthCallback() {
  const router = useRouter()
  const started = useRef(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (started.current) return
    started.current = true
    const code = new URLSearchParams(window.location.search).get('code')
    if (!code) {
      setError('Sign-in link is missing or expired. Please try again.')
      return
    }
    apiRequest<{ token: string; user: { name: string; email: string } }>('/auth/oauth/exchange', {
      method: 'POST',
      body: jsonBody({ code }),
    })
      .then((result) => {
        setAuthUser(result.user)
        router.replace('/dashboard')
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not complete sign-in.'))
  }, [router])

  return (
    <div className="text-center">
      <h1 className="text-2xl font-bold tracking-tight">Completing sign-in</h1>
      {error
        ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>
        : <p className="mt-3 text-sm text-muted-foreground">Please wait while we finish signing you in.</p>}
    </div>
  )
}
