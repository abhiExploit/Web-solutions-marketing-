'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AuthField } from '@/components/auth/auth-layout'
import { apiRequest, jsonBody, setAuthToken, setAuthUser } from '@/lib/api-client'

export function ResetPasswordForm() {
  const [token, setToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '')
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    if (password !== confirmation) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    try {
      const result = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: jsonBody({ token, password }),
      })
      setAuthToken(null)
      setAuthUser(null)
      setMessage(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not reset your password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Choose a new password</h1>
      <p className="mt-2 text-sm text-muted-foreground">Reset links expire after 30 minutes.</p>
      <form className="mt-8 flex flex-col gap-4" onSubmit={submit}>
        {!token && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">This reset link is missing or invalid.</p>}
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}
        <AuthField
          id="password"
          label="New password"
          type="password"
          placeholder="At least 8 characters"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
        />
        <AuthField
          id="confirm-password"
          label="Confirm password"
          type="password"
          placeholder="Enter your new password again"
          value={confirmation}
          onChange={setConfirmation}
          autoComplete="new-password"
        />
        <button
          type="submit"
          disabled={submitting || !token}
          className="h-11 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {submitting ? 'Updating…' : 'Update password'}
        </button>
      </form>
      {message && (
        <p className="mt-6 text-center text-sm">
          <Link href="/login" className="font-semibold text-primary hover:underline">Go to login</Link>
        </p>
      )}
    </>
  )
}
