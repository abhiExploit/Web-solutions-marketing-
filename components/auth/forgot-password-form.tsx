'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { AuthField } from '@/components/auth/auth-layout'
import { apiRequest, jsonBody } from '@/lib/api-client'

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    setSent(false)
    setSubmitting(true)
    try {
      const result = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: jsonBody({ email }),
      })
      setMessage(result.message)
      setSent(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not request a reset code.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Reset your password</h1>
      <p className="mt-2 text-sm text-muted-foreground">Enter your account email and we’ll send a one-time reset code.</p>
      <form className="mt-8 flex flex-col gap-4" onSubmit={submit}>
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}
        <AuthField
          id="email"
          label="Email address"
          type="email"
          placeholder="Enter your email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
        />
        <button
          type="submit"
          disabled={submitting}
          className="h-11 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {submitting ? 'Sending…' : 'Send reset code'}
        </button>
      </form>
      {sent && (
        <p className="mt-6 text-center text-sm">
          <Link href={`/reset-password?email=${encodeURIComponent(email)}`} className="font-semibold text-primary hover:underline">
            Enter the code to reset your password
          </Link>
        </p>
      )}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link href="/login" className="font-semibold text-primary hover:underline">Back to login</Link>
      </p>
    </>
  )
}
