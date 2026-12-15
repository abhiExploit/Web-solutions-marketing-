import { OrderStatus } from '@/components/checkout/order-status'
import { SiteHeader } from '@/components/site/site-header'

export const metadata = { title: 'Order Confirmed — WebSolutions' }

export default function OrderConfirmationPage() {
  return (
    <>
      <SiteHeader tone="light" />
      <main className="flex min-h-[calc(100svh-4rem)] items-center justify-center px-4 py-12">
        <OrderStatus />
      </main>
    </>
  )
}
