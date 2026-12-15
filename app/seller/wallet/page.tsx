import { AppShell } from '@/components/app/app-shell'
import { WalletPanel } from '@/components/seller/wallet-panel'

export const metadata = { title: 'Wallet & Earnings — WebSolutions' }

export default function WalletPage() {
  return (
    <AppShell role="seller">
      <WalletPanel />
    </AppShell>
  )
}
