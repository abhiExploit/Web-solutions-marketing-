import Link from 'next/link'
import { AppShell } from '@/components/app/app-shell'
import { PageHeading } from '@/components/shared/ui-bits'

export const metadata = { title: 'Pages — WebSolutions' }

const pages = [
  { href: '/dashboard', label: 'Dashboard', description: 'Customer dashboard and account overview.' },
  { href: '/templates', label: 'Templates', description: 'Browse available marketplace templates.' },
  { href: '/freelancers', label: 'Freelancers', description: 'Browse the freelancer marketplace.' },
  { href: '/orders', label: 'Orders', description: 'Customer purchase history.' },
  { href: '/messages', label: 'Messages', description: 'Customer and seller conversations.' },
]

export default function AdminPagesPage() {
  return (
    <AppShell role="admin">
      <PageHeading title="Pages" description="Quick links to the main application pages." />
      <div className="grid gap-4 sm:grid-cols-2">
        {pages.map((page) => (
          <Link key={page.href} href={page.href} className="rounded-xl border border-border bg-card p-5 hover:border-primary">
            <p className="font-semibold">{page.label}</p>
            <p className="mt-1 text-sm text-muted-foreground">{page.description}</p>
          </Link>
        ))}
      </div>
    </AppShell>
  )
}
