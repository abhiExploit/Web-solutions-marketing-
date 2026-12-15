'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest, jsonBody } from '@/lib/api-client'
import { PageHeading, StatCard } from '@/components/shared/ui-bits'
import { formatINR } from '@/lib/sample-data'
import { cn } from '@/lib/utils'

type WalletData = {
  balance: number
  totalEarnings: number
  totalWithdrawn: number
  payoutsConfigured: boolean
  payoutsConnected: boolean
  payoutsEnabled: boolean
  payoutDetailsSubmitted: boolean
  withdrawals: {
    id: string
    amount: number
    status: string
    createdAt: string
  }[]
  transactions: {
    id: string
    type: string
    description: string
    amount: number
    date: string
  }[]
}

export function WalletPanel() {
  const [wallet, setWallet] = useState<WalletData | null>(null)
  const [amount, setAmount] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function loadWallet() {
    const data = await apiRequest<WalletData>('/seller/wallet')
    setWallet(data)
  }

  useEffect(() => {
    loadWallet().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load wallet.'))
  }, [])

  async function withdraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSubmitting(true)
    try {
      const result = await apiRequest<{ pending: boolean }>('/seller/withdrawals', {
        method: 'POST',
        body: jsonBody({ amount: Number(amount) }),
      })
      setAmount('')
      setShowForm(false)
      setNotice(result.pending
        ? 'The transfer status is still being confirmed. You can safely retry it from the withdrawal list.'
        : 'The transfer was sent to your connected Stripe account. Your bank payout follows its payout schedule.')
      await loadWallet()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Withdrawal failed.')
    } finally {
      setSubmitting(false)
    }
  }

  async function connectPayoutAccount() {
    setError('')
    try {
      const { url } = await apiRequest<{ url: string }>('/seller/payouts/onboarding', { method: 'POST' })
      window.location.assign(url)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open Stripe payout setup.')
    }
  }

  async function retryWithdrawal(id: string) {
    setError('')
    setNotice('')
    setSubmitting(true)
    try {
      const result = await apiRequest<{ pending: boolean }>(`/seller/withdrawals/${encodeURIComponent(id)}/retry`, { method: 'POST' })
      setNotice(result.pending
        ? 'The transfer is still being confirmed. It is safe to retry again later.'
        : 'The transfer was sent to your connected Stripe account.')
      await loadWallet()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not retry the withdrawal.')
    } finally {
      setSubmitting(false)
    }
  }

  if (!wallet && !error) return <p className="text-sm text-muted-foreground">Loading your wallet…</p>

  return (
    <>
      <PageHeading
        title="Wallet & Earnings"
        description="Manage your balance and earnings."
        action={
          <div className="flex flex-wrap gap-2">
            {wallet?.payoutsConfigured && !wallet.payoutsEnabled && (
              <button
                type="button"
                onClick={() => void connectPayoutAccount()}
                className="rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary hover:bg-secondary"
              >
                {wallet.payoutsConnected ? 'Complete Stripe Setup' : 'Set Up Stripe Payouts'}
              </button>
            )}
            <button
              type="button"
              disabled={!wallet || wallet.balance <= 0 || !wallet.payoutsEnabled}
              onClick={() => setShowForm((visible) => !visible)}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              Withdraw
            </button>
          </div>
        }
      />
      {error && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg bg-secondary p-3 text-sm text-foreground">{notice}</p>}
      {wallet && !wallet.payoutsConfigured && (
        <p className="mb-4 text-sm text-muted-foreground">Seller payouts are unavailable until Stripe Connect is configured by the service operator.</p>
      )}
      {wallet?.payoutsConfigured && !wallet.payoutsConnected && (
        <p className="mb-4 text-sm text-muted-foreground">Set up a Stripe Express account to receive seller payouts.</p>
      )}
      {wallet?.payoutsConnected && !wallet.payoutsEnabled && (
        <p className="mb-4 text-sm text-muted-foreground">Complete the required Stripe account details to enable withdrawals.</p>
      )}
      {showForm && wallet && (
        <form onSubmit={withdraw} className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Withdrawal amount (INR)
            <input
              type="number"
              min="0.01"
              max={wallet.balance}
              step="0.01"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="h-10 rounded-lg border border-input px-3 font-normal"
            />
          </label>
          <button type="submit" disabled={submitting} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
            {submitting ? 'Requesting…' : 'Confirm withdrawal'}
          </button>
        </form>
      )}
      {wallet && (
        <>
          {wallet.withdrawals.length > 0 && (
            <section className="mb-6 rounded-xl border border-border bg-card p-5">
              <h2 className="font-semibold">Withdrawal Status</h2>
              <ul className="mt-3 divide-y divide-border">
                {wallet.withdrawals.map((withdrawal) => (
                  <li key={withdrawal.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <span>{formatINR(withdrawal.amount)} — {withdrawal.status}</span>
                    <span className="text-xs text-muted-foreground">{new Date(withdrawal.createdAt).toLocaleString()}</span>
                    {withdrawal.status === 'Processing' && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void retryWithdrawal(withdrawal.id)}
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                      >
                        Retry transfer safely
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard value={formatINR(wallet.balance)} label="Available Balance" className="border-primary/30 bg-secondary/50" />
            <StatCard value={formatINR(wallet.totalEarnings)} label="Total Earnings" />
            <StatCard value={formatINR(wallet.totalWithdrawn)} label="Total Withdrawn" />
          </div>
          <section className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between px-5 py-4">
              <h2 className="font-semibold">Recent Transactions</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-medium">Type</th>
                    <th scope="col" className="px-5 py-3 font-medium">Description</th>
                    <th scope="col" className="px-5 py-3 text-right font-medium">Amount</th>
                    <th scope="col" className="px-5 py-3 text-right font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {wallet.transactions.map((transaction) => (
                    <tr key={transaction.id}>
                      <td className="whitespace-nowrap px-5 py-3 font-medium">{transaction.type}</td>
                      <td className="px-5 py-3 text-muted-foreground">{transaction.description}</td>
                      <td className={cn('whitespace-nowrap px-5 py-3 text-right font-semibold', transaction.amount >= 0 ? 'text-success' : 'text-destructive')}>
                        {transaction.amount >= 0 ? '+' : '-'}{formatINR(Math.abs(transaction.amount))}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right text-muted-foreground">{transaction.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {wallet.transactions.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No transactions yet.</p>}
            </div>
          </section>
        </>
      )}
    </>
  )
}
