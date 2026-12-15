'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { AuthField } from '@/components/auth/auth-layout'
import { SocialButtons } from '@/components/auth/social-buttons'
import { apiRequest, jsonBody, setAuthUser } from '@/lib/api-client'

export function LoginForm() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const result = await apiRequest<{ token: string; user: { name: string; email: string; role: 'user' | 'admin' } }>('/auth/login', {
        method: 'POST',
        body: jsonBody({ email, password }),
      })
      setAuthUser(result.user)
      const next = new URLSearchParams(window.location.search).get('next')
      const destination = next ? new URL(next, window.location.origin) : null
      router.push(result.user.role === 'admin'
        ? '/admin'
        : destination?.origin === window.location.origin
        ? `${destination.pathname}${destination.search}${destination.hash}`
        : '/dashboard')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Login failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Welcome Back!</h1>
      <p className="mt-2 text-sm text-muted-foreground">Login to your account to continue.</p>

      <form
        className="mt-8 flex flex-col gap-4"
        onSubmit={submit}
      >
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        <AuthField
          id="email"
          label="Email address"
          type="email"
          placeholder="Enter your email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
        />
        <AuthField
          id="password"
          label="Password"
          type={showPassword ? 'text' : 'password'}
          placeholder="Enter your password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          trailing={
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="p-1 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          }
        />
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-xs text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="h-11 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          {submitting ? 'Logging in…' : 'Login'}
        </button>
      </form>

      <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or continue with
        <span className="h-px flex-1 bg-border" />
      </div>
      <SocialButtons />

      <p className="mt-8 text-center text-sm text-muted-foreground">
        {"Don't have an account? "}
        <Link href="/signup" className="font-semibold text-primary hover:underline">
          Sign up
        </Link>
      </p>
    </>
  )
}
