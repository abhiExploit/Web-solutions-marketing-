'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CreditCard, Lock, Smartphone, Wallet } from 'lucide-react'
import { apiRequest, getAuthUser, jsonBody } from '@/lib/api-client'
import { formatINR, sampleTemplates, type Freelancer, type Template } from '@/lib/sample-data'
import { cn } from '@/lib/utils'

type CheckoutItem = {
  id: string
  name: string
  price: number
  image: string
  premium: boolean
  kind: 'template' | 'freelancer'
}

const methods = [
  { id: 'card', label: 'Credit / Debit Card', icon: CreditCard },
  { id: 'paypal', label: 'PayPal', icon: Wallet },
  { id: 'upi', label: 'UPI', icon: Smartphone },
  { id: 'wallet', label: 'Wallet', icon: Wallet },
] as const
type PaymentMethod = (typeof methods)[number]

export function PaymentForm() {
  const router = useRouter()
  const [item, setItem] = useState<CheckoutItem>({ ...sampleTemplates[0], kind: 'template' })
  const [hours, setHours] = useState(1)
  const [method, setMethod] = useState<(typeof methods)[number]['id']>('card')
  const [stripeEnabled, setStripeEnabled] = useState(false)
  const [availableMethods, setAvailableMethods] = useState<PaymentMethod[]>([...methods])
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    apiRequest<{ stripeEnabled: boolean; methods: string[] }>('/payments/config')
      .then((config) => {
        setStripeEnabled(config.stripeEnabled)
        const options = config.stripeEnabled
          ? methods.filter((methodOption) => methodOption.id === 'wallet' || config.methods.includes(methodOption.id))
          : [...methods]
        setAvailableMethods(options)
        if (options.length > 0 && !options.some((option) => option.id === method)) {
          setMethod(options[0].id)
        }
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load payment options.'))
    if (params.get('payment') === 'cancelled') {
      setError('Payment was cancelled. No charge was made; you can try again.')
    }
    const templateId = params.get('template')
    const freelancerId = params.get('freelancer')
    if (freelancerId) {
      apiRequest<Freelancer>(`/freelancers/${encodeURIComponent(freelancerId)}`)
        .then((freelancer) => setItem({
          id: freelancer.id,
          name: freelancer.name,
          price: freelancer.rate,
          image: freelancer.avatar,
          premium: true,
          kind: 'freelancer',
        }))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load freelancer.'))
      return
    }
    if (templateId) {
      apiRequest<Template>(`/templates/${encodeURIComponent(templateId)}`)
        .then((template) => setItem({ ...template, kind: 'template' }))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load template.'))
    }
  }, [])

  useEffect(() => {
    if (item.kind === 'freelancer' && method === 'wallet') {
      const nextMethod = availableMethods.find((option) => option.id !== 'wallet')
      if (nextMethod) setMethod(nextMethod.id)
    }
  }, [availableMethods, item.kind, method])

  const subtotal = item.price * (item.kind === 'freelancer' ? hours : 1)
  const fee = subtotal * 0.1
  const total = subtotal + fee

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!getAuthUser()) {
      router.push(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`)
      return
    }

    setSubmitting(true)
    try {
      const orderBody = item.kind === 'template'
        ? { templateId: item.id, paymentMethod: method }
        : { freelancerId: item.id, hours, paymentMethod: method }
      const { order, checkoutUrl } = await apiRequest<{ order: { id: string }; checkoutUrl: string | null }>('/orders', {
        method: 'POST',
        body: jsonBody(orderBody),
      })
      if (checkoutUrl) {
        window.location.assign(checkoutUrl)
        return
      }
      router.push(`/order-confirmation?id=${encodeURIComponent(order.id)}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not place the order.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 py-10 md:px-6 lg:grid-cols-[1.2fr_1fr]">
      <section className="rounded-xl border border-border bg-card p-6">
        <h1 className="text-xl font-bold tracking-tight">Payment Method</h1>

        <fieldset className="mt-5 flex flex-col gap-2">
          <legend className="sr-only">Choose a payment method</legend>
          {availableMethods.filter((m) => item.kind !== 'freelancer' || m.id !== 'wallet').map((m) => {
            const Icon = m.icon
            return (
              <label
                key={m.id}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm',
                  method === m.id ? 'border-primary bg-secondary/60' : 'border-border hover:bg-muted',
                )}
              >
                <input
                  type="radio"
                  name="method"
                  value={m.id}
                  checked={method === m.id}
                  onChange={() => setMethod(m.id)}
                  className="accent-primary"
                />
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                {m.label}
              </label>
            )
          })}
        </fieldset>

        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={submit}
        >
          {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {item.kind === 'freelancer' && (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Starter booking length (hours)
              <input
                type="number"
                min="1"
                max="200"
                value={hours}
                onChange={(event) => setHours(Math.max(1, Math.min(200, Number(event.target.value))))}
                className="h-10 rounded-lg border border-input px-3 font-normal"
              />
            </label>
          )}
          <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
            {method === 'wallet'
              ? 'Wallet checkout uses your available earnings balance. No external card details are collected.'
              : stripeEnabled
                ? 'You will be redirected to Stripe to complete your payment securely.'
                : 'Payments are not connected yet. No card details are collected; paid orders remain pending until a payment provider is configured.'}
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="mt-2 h-11 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {submitting ? 'Placing order…' : `${item.price === 0 ? 'Get Free Template' : method === 'wallet' ? 'Pay with Wallet' : item.kind === 'freelancer' ? 'Request Hire' : 'Place Order'} - ${formatINR(total)}`}
          </button>
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" aria-hidden="true" />
            {method === 'wallet'
              ? 'Your wallet balance will be checked before purchase.'
              : stripeEnabled
                ? 'Your payment is processed securely by Stripe.'
                : 'Secure payment processing will be available after provider setup.'}
          </p>
        </form>
      </section>

      <aside className="h-fit rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-bold">Order Summary</h2>
        <div className="mt-4 flex items-center gap-3">
          <div className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-muted">
            <Image src={item.image || '/placeholder.svg'} alt="" fill sizes="64px" className="object-cover" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold">{item.kind === 'template' ? `${item.name} Template` : item.name}</p>
            <p className="text-xs text-muted-foreground">
              {item.kind === 'freelancer' ? `${hours} hour${hours === 1 ? '' : 's'} at ${formatINR(item.price)}/hr` : item.premium ? 'Premium Template' : 'Free Template'}
            </p>
          </div>
          <p className="text-sm font-semibold">{formatINR(item.price)}</p>
        </div>
        <dl className="mt-6 flex flex-col gap-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>{formatINR(subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Platform Fee (10%)</dt>
            <dd>{formatINR(fee)}</dd>
          </div>
          <div className="mt-2 flex justify-between border-t border-border pt-3 text-base font-bold">
            <dt>Total</dt>
            <dd>{formatINR(total)}</dd>
          </div>
        </dl>
      </aside>
    </div>
  )
}
