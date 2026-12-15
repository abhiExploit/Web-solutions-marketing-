'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CloudUpload, ImageIcon } from 'lucide-react'
import { apiRequest, getAuthUser } from '@/lib/api-client'
import { templateCategories, type Template } from '@/lib/sample-data'
import { cn } from '@/lib/utils'

const inputClass =
  'h-11 w-full rounded-lg border border-input bg-white px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'
const textAreaClass =
  'min-h-24 w-full rounded-lg border border-input bg-white px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20'

function DropZone({
  id,
  icon: Icon,
  label,
  hint,
  accept,
  file,
  onFile,
}: {
  id: string
  icon: typeof CloudUpload
  label: string
  hint: string
  accept: string
  file: File | null
  onFile: (file: File | null) => void
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input bg-muted/40 px-4 py-8 text-center hover:border-primary hover:bg-secondary/40"
    >
      <Icon className="size-8 text-primary" aria-hidden="true" />
      <span className="text-sm font-medium">{file?.name ?? label}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
      <input
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
    </label>
  )
}

export function UploadTemplateForm() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [editingId, setEditingId] = useState('')
  const [isPaid, setIsPaid] = useState(true)
  const [price, setPrice] = useState('1599')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id')
    if (!id) return
    apiRequest<Template>(`/seller/templates/${encodeURIComponent(id)}`)
      .then((template) => {
        setEditingId(template.id)
        setName(template.name)
        setCategory(template.category)
        setDescription(template.description)
        setPreviewUrl(template.previewUrl ?? '')
        setPrice(String(template.price))
        setIsPaid(template.price > 0)
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load template.'))
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!getAuthUser()) {
      router.push(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`)
      return
    }
    if (!editingId && !file) {
      setError('Choose a ZIP or RAR template file before uploading.')
      return
    }
    if (isPaid && (!Number.isFinite(Number(price)) || Number(price) <= 0)) {
      setError('Enter a price greater than zero, or choose Free.')
      return
    }

    setSubmitting(true)
    try {
      if (editingId) {
        await apiRequest(`/seller/templates/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, category, price: isPaid ? Number(price) : 0, description, previewUrl }),
        })
      } else {
        const data = new FormData()
        data.set('name', name)
        data.set('category', category)
        data.set('price', isPaid ? price : '0')
        data.set('description', description)
        data.set('previewUrl', previewUrl)
        if (file) data.set('archive', file)
        if (preview) data.set('preview', preview)
        await apiRequest('/seller/templates', { method: 'POST', body: data })
      }
      router.push('/seller/templates')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Template upload failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      className="flex max-w-3xl flex-col gap-5 rounded-xl border border-border bg-card p-6"
      onSubmit={submit}
    >
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {editingId && <p className="text-sm text-muted-foreground">Saving changes sends the listing back for review. Uploaded files remain unchanged.</p>}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="tpl-name" className="text-sm font-medium">
          Template Name
        </label>
        <input id="tpl-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter template name" className={inputClass} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="tpl-description" className="text-sm font-medium">Description</label>
        <textarea id="tpl-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={3000} className={textAreaClass} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="tpl-preview-url" className="text-sm font-medium">Live Preview URL (optional)</label>
        <input
          id="tpl-preview-url"
          type="url"
          value={previewUrl}
          onChange={(event) => setPreviewUrl(event.target.value)}
          placeholder="https://your-demo.example.com"
          maxLength={2048}
          className={inputClass}
        />
        <p className="text-xs text-muted-foreground">Provide an HTTPS link to a hosted demo of your template.</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="tpl-category" className="text-sm font-medium">
          Category
        </label>
        <select
          id="tpl-category"
          required
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className={cn(inputClass, !category && 'text-muted-foreground')}
        >
          <option value="" disabled>
            Select category
          </option>
          {templateCategories.slice(1).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Price</span>
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Pricing" className="flex rounded-lg border border-input p-1">
            {[
              { value: false, label: 'Free' },
              { value: true, label: 'Paid' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                role="radio"
                aria-checked={isPaid === opt.value}
                onClick={() => setIsPaid(opt.value)}
                className={cn(
                  'rounded-md px-4 py-1.5 text-sm font-medium',
                  isPaid === opt.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {isPaid && (
            <label className="relative">
              <span className="sr-only">Price in INR</span>
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
              <input
                type="number"
                min="1"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={cn(inputClass, 'w-32 pl-7')}
              />
            </label>
          )}
        </div>
      </div>

      {!editingId && <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Template File (ZIP)</span>
          <DropZone
            id="tpl-file"
            icon={CloudUpload}
            label="Click to upload or drag and drop"
            hint="ZIP, RAR (Max 50MB)"
            accept=".zip,.rar"
            file={file}
            onFile={setFile}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Preview Image</span>
          <DropZone
            id="tpl-preview"
            icon={ImageIcon}
            label="Click to upload or drag and drop"
            hint="PNG, JPG (Max 5MB)"
            accept="image/png,image/jpeg"
            file={preview}
            onFile={setPreview}
          />
        </div>
      </div>}

      <button type="submit" disabled={submitting} className="h-11 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
        {submitting ? 'Saving…' : editingId ? 'Save Changes' : 'Upload Template'}
      </button>
    </form>
  )
}
