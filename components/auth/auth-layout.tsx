import Image from 'next/image'
import { Logo } from '@/components/brand/logo'

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <main className="flex flex-col bg-white px-6 py-8 md:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">{children}</div>
      </main>
      <aside className="relative hidden flex-col items-center justify-center overflow-hidden bg-navy p-12 text-white lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(21,101,245,0.35),transparent_60%)]"
        />
        <div className="relative aspect-square w-full max-w-md">
          <Image
            src="/images/auth-illustration.png"
            alt=""
            fill
            sizes="40vw"
            className="rounded-2xl object-cover"
          />
        </div>
        <div className="relative mt-8 text-center">
          <p className="text-2xl font-bold">{'Build. Sell. Grow.'}</p>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-white/70">
            Join our community of developers, designers and creators.
          </p>
        </div>
      </aside>
    </div>
  )
}
export function AuthField({
  id,
  label,
  type = 'text',
  placeholder,
  value,
  onChange,
  autoComplete,
  trailing,
  inputMode,
  pattern,
  maxLength,
}: {
  id: string
  label: string
  type?: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  autoComplete?: string
  trailing?: React.ReactNode
  inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url'
  pattern?: string
  maxLength?: number
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={type}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          pattern={pattern}
          maxLength={maxLength}
          className="h-11 w-full rounded-lg border border-input bg-white px-3 pr-10 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
        {trailing && <div className="absolute right-2 top-1/2 -translate-y-1/2">{trailing}</div>}
      </div>
    </div>
  )
}
