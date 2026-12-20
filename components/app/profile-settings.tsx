'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { PageHeading } from '@/components/shared/ui-bits'
import { apiRequest, jsonBody, setAuthUser } from '@/lib/api-client'

type Profile = {
  name: string
  email: string
  bio: string
  location: string
  website: string
  avatarUrl: string
  notificationPreferences: { emailUpdates: boolean; productUpdates: boolean }
  templatePreferences: { defaultCategory: string; selectedTemplateId: string }
}

type SellerTemplate = { id: string; name: string; status: string }

const emptyProfile: Profile = {
  name: '',
  email: '',
  bio: '',
  location: '',
  website: '',
  avatarUrl: '',
  notificationPreferences: { emailUpdates: true, productUpdates: false },
  templatePreferences: { defaultCategory: '', selectedTemplateId: '' },
}

export function ProfileSettings({ profileOnly = false }: { profileOnly?: boolean }) {
  const [profile, setProfile] = useState<Profile>(emptyProfile)
  const [templates, setTemplates] = useState<SellerTemplate[]>([])
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    Promise.all([
      apiRequest<Profile>('/auth/profile'),
      profileOnly ? Promise.resolve([]) : apiRequest<SellerTemplate[]>('/seller/templates'),
    ])
      .then(([savedProfile, uploadedTemplates]) => {
        setProfile({ ...emptyProfile, ...savedProfile })
        setTemplates(uploadedTemplates)
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load your settings.'))
      .finally(() => setLoading(false))
  }, [profileOnly])

  function update<K extends keyof Profile>(key: K, value: Profile[K]) {
    setProfile((current) => ({ ...current, [key]: value }))
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const saved = await apiRequest<Profile>('/auth/profile', {
        method: 'PATCH',
        body: jsonBody({
          name: profile.name,
          bio: profile.bio,
          location: profile.location,
          website: profile.website,
          avatarUrl: profile.avatarUrl,
        }),
      })
      setProfile((current) => ({ ...current, ...saved }))
      setAuthUser({ name: saved.name, email: saved.email, avatarUrl: saved.avatarUrl })
      window.dispatchEvent(new CustomEvent('websolutions:user-updated'))
      setNotice('Profile saved.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your profile.')
    } finally {
      setSaving(false)
    }
  }

  async function uploadPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    setNotice('')

    const acceptedTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
    if (!acceptedTypes.has(file.type)) {
      setError('Choose a PNG, JPEG, or WebP image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Profile photos must be no larger than 5MB.')
      return
    }

    setUploading(true)
    try {
      const form = new FormData()
      form.append('avatar', file)
      const saved = await apiRequest<Profile>('/auth/profile/avatar', {
        method: 'POST',
        body: form,
      })
      setProfile((current) => ({ ...current, ...saved }))
      setAuthUser({ name: saved.name, email: saved.email, avatarUrl: saved.avatarUrl })
      window.dispatchEvent(new CustomEvent('websolutions:user-updated'))
      setNotice('Profile photo uploaded.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not upload your profile photo.')
    } finally {
      setUploading(false)
    }
  }

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const saved = await apiRequest<Profile>('/auth/preferences', {
        method: 'PATCH',
        body: jsonBody({
          notificationPreferences: profile.notificationPreferences,
          templatePreferences: profile.templatePreferences,
        }),
      })
      setProfile((current) => ({ ...current, ...saved }))
      setNotice('Preferences saved.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your preferences.')
    } finally {
      setSaving(false)
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const result = await apiRequest<{ message: string }>('/auth/me/change-password', {
        method: 'POST',
        body: jsonBody({ currentPassword, newPassword }),
      })
      setCurrentPassword('')
      setNewPassword('')
      setNotice(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update your password.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading your settings…</p>

  return (
    <>
      <PageHeading
        title={profileOnly ? 'Your Profile' : 'Settings'}
        description={profileOnly ? 'Manage the details shown on your account.' : 'Update your profile, security, and preferences.'}
      />
      {error && <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg bg-muted p-3 text-sm">{notice}</p>}

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">Profile details</h2>
        <p className="mt-1 text-sm text-muted-foreground">Signed in as {profile.email}</p>
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center">
          <Image
            src={profile.avatarUrl || '/placeholder.svg'}
            alt={profile.name || 'Profile'}
            width={96}
            height={96}
            className="size-24 rounded-full object-cover"
          />
          <div>
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted">
              {uploading ? 'Uploading…' : 'Upload profile photo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={uploading}
                onChange={(event) => void uploadPhoto(event)}
                className="sr-only"
              />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">PNG, JPEG, or WebP. Maximum size: 5MB.</p>
          </div>
        </div>
        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={saveProfile}>
          <label className="grid gap-1.5 text-sm font-medium">
            Full name
            <input required minLength={2} maxLength={100} value={profile.name} onChange={(event) => update('name', event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Location
            <input maxLength={120} value={profile.location} onChange={(event) => update('location', event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
            About you
            <textarea maxLength={500} rows={4} value={profile.bio} onChange={(event) => update('bio', event.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Website (HTTPS)
            <input type="url" placeholder="https://example.com" value={profile.website} onChange={(event) => update('website', event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Avatar image URL (HTTPS)
            <input type="url" placeholder="https://example.com/avatar.jpg" value={profile.avatarUrl} onChange={(event) => update('avatarUrl', event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
          </label>
          <div className="sm:col-span-2">
            <button disabled={saving} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
              {saving ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      </section>

      {!profileOnly && (
        <>
          <section className="mt-6 rounded-xl border border-border bg-card p-5">
            <h2 className="font-semibold">Notification preferences</h2>
            <form className="mt-4 grid gap-4" onSubmit={savePreferences}>
              <label className="flex items-center gap-3 text-sm">
                <input type="checkbox" checked={profile.notificationPreferences.emailUpdates} onChange={(event) => update('notificationPreferences', { ...profile.notificationPreferences, emailUpdates: event.target.checked })} />
                Email me about account activity and messages
              </label>
              <label className="flex items-center gap-3 text-sm">
                <input type="checkbox" checked={profile.notificationPreferences.productUpdates} onChange={(event) => update('notificationPreferences', { ...profile.notificationPreferences, productUpdates: event.target.checked })} />
                Send me product news and updates
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-medium">
                  Default template category
                  <select value={profile.templatePreferences.defaultCategory} onChange={(event) => update('templatePreferences', { ...profile.templatePreferences, defaultCategory: event.target.value })} className="h-10 rounded-lg border border-input bg-background px-3 font-normal">
                    <option value="">No preference</option>
                    {['Business', 'Portfolio', 'Ecommerce', 'Blog', 'Landing Page', 'Others'].map((category) => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Preferred uploaded template
                  <select value={profile.templatePreferences.selectedTemplateId} onChange={(event) => update('templatePreferences', { ...profile.templatePreferences, selectedTemplateId: event.target.value })} className="h-10 rounded-lg border border-input bg-background px-3 font-normal">
                    <option value="">None selected</option>
                    {templates.map((template) => <option key={template.id} value={template.id}>{template.name} ({template.status})</option>)}
                  </select>
                </label>
              </div>
              <button disabled={saving} className="h-10 justify-self-start rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
                {saving ? 'Saving…' : 'Save preferences'}
              </button>
            </form>
          </section>

          <section className="mt-6 rounded-xl border border-border bg-card p-5">
            <h2 className="font-semibold">Change password</h2>
            <p className="mt-1 text-sm text-muted-foreground">Use at least 8 characters. Other active sessions will be signed out.</p>
            <form className="mt-4 grid max-w-xl gap-4" onSubmit={changePassword}>
              <label className="grid gap-1.5 text-sm font-medium">
                Current password
                <input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                New password
                <input required minLength={8} maxLength={128} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 font-normal" />
              </label>
              <button disabled={saving} className="h-10 justify-self-start rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
                {saving ? 'Updating…' : 'Update password'}
              </button>
            </form>
          </section>
          <p className="mt-5 text-sm text-muted-foreground">Need to reset your password instead? <Link href="/forgot-password" className="font-semibold text-primary hover:underline">Request a reset code</Link></p>
        </>
      )}
    </>
  )
}
