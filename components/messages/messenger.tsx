'use client'

import { useEffect, useRef, useState } from 'react'
import { Paperclip, Search, Send } from 'lucide-react'
import { apiDownload, apiRequest, jsonBody, streamServerEvents } from '@/lib/api-client'
import { type ChatMessage } from '@/lib/sample-data'
import { cn } from '@/lib/utils'

type Conversation = {
  id: string
  name: string
  preview: string
  time: string
  unread: number
}

function normalizeMessage(message: ChatMessage): ChatMessage | null {
  if (!message || typeof message !== 'object') return null
  const text = typeof message.text === 'string' ? message.text.trim() : ''
  const attachment = message.attachment
  const hasAttachment = attachment &&
    typeof attachment.name === 'string' &&
    Boolean(attachment.name.trim()) &&
    Number.isFinite(attachment.size) &&
    attachment.size >= 0
  if (!text && !hasAttachment) return null
  return { ...message, text, attachment: hasAttachment ? attachment : undefined }
}

function normalizeMessageList(messages: ChatMessage[]) {
  if (!Array.isArray(messages)) throw new Error('The server returned an invalid message list.')
  const seenIds = new Set<string>()
  return messages
    .map(normalizeMessage)
    .filter((message): message is ChatMessage => {
      if (!message || seenIds.has(message.id)) return false
      seenIds.add(message.id)
      return true
    })
}

export function Messenger() {
  const [activeId, setActiveId] = useState('')
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [attachment, setAttachment] = useState<File | null>(null)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [liveError, setLiveError] = useState('')
  const [sending, setSending] = useState(false)
  const attachmentInput = useRef<HTMLInputElement>(null)
  const activeIdRef = useRef(activeId)

  useEffect(() => {
    let cancelled = false
    apiRequest<Conversation[]>('/conversations')
      .then((items) => {
        if (cancelled) return
        setConversations(items)
        const requestedId = new URLSearchParams(window.location.search).get('contact')
        setActiveId(items.find((item) => item.id === requestedId)?.id ?? items[0]?.id ?? '')
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load conversations.')
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer: number | undefined
    let cancelled = false

    function handleEvent(event: { type: string; conversationId?: string; message?: ChatMessage }) {
      if (event.type !== 'message' || !event.conversationId || !event.message) return
      const message = normalizeMessage(event.message)
      if (!message) return
      const { conversationId } = event
      setConversations((items) => items.map((item) => item.id === conversationId
        ? {
            ...item,
            preview: message.text || `Attachment: ${message.attachment?.name ?? 'file'}`,
            time: message.time,
            unread: conversationId === activeIdRef.current ? 0 : item.unread + 1,
          }
        : item))
      if (conversationId === activeIdRef.current) {
        setMessages((items) => items.some((item) => item.id === message.id) ? items : [...items, message])
      }
    }

    async function connect() {
      while (!cancelled) {
        try {
          await streamServerEvents(handleEvent, controller.signal, () => setLiveError(''))
          if (!cancelled) throw new Error('The live message connection closed.')
        } catch (reason) {
          if (cancelled) return
          setLiveError(reason instanceof Error ? reason.message : 'Live message updates disconnected.')
          await new Promise<void>((resolve) => {
            const onAbort = () => {
              if (retryTimer !== undefined) window.clearTimeout(retryTimer)
              resolve()
            }
            retryTimer = window.setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort)
              resolve()
            }, 2000)
            controller.signal.addEventListener('abort', onAbort, { once: true })
          })
        }
      }
    }

    void connect()
    return () => {
      cancelled = true
      controller.abort()
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    }
  }, [])

  useEffect(() => {
    if (!activeId) {
      setMessages([])
      return
    }
    let cancelled = false
    setMessages([])
    apiRequest<ChatMessage[]>(`/conversations/${encodeURIComponent(activeId)}/messages`)
      .then((items) => {
        if (!cancelled) {
          const validMessages = normalizeMessageList(items)
          setMessages((current) => {
            const loadedIds = new Set(validMessages.map((item) => item.id))
            return [...validMessages, ...current.filter((item) => !loadedIds.has(item.id))]
          })
        }
      })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load messages.') })
    return () => { cancelled = true }
  }, [activeId])

  const active = conversations.find((conversation) => conversation.id === activeId) ?? null
  const visibleConversations = conversations.filter((conversation) => conversation.name.toLowerCase().includes(filter.toLowerCase()))
  async function send() {
    const text = draft.trim()
    if ((!text && !attachment) || !active || sending) return
    setError('')
    setSending(true)
    try {
      const body = attachment
        ? (() => {
            const form = new FormData()
            if (text) form.set('text', text)
            form.set('attachment', attachment)
            return form
          })()
        : jsonBody({ text })
      const message = await apiRequest<ChatMessage>(`/conversations/${encodeURIComponent(activeId)}/messages`, {
        method: 'POST',
        body,
      })
      const validMessage = normalizeMessage(message)
      if (!validMessage) throw new Error('The server returned an empty message.')
      setMessages((items) => items.some((item) => item.id === validMessage.id) ? items : [...items, validMessage])
      setConversations((items) => items.map((item) => item.id === activeId
        ? { ...item, preview: text || `Attachment: ${attachment?.name}`, time: validMessage.time, unread: 0 }
        : item))
      setDraft('')
      setAttachment(null)
      if (attachmentInput.current) attachmentInput.current.value = ''
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send message.')
    } finally {
      setSending(false)
    }
  }

  async function downloadAttachment(message: ChatMessage) {
    if (!message.attachment) return
    setError('')
    try {
      const { blob, filename } = await apiDownload(message.attachment.url)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename ?? message.attachment.name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not download attachment.')
    }
  }

  return (
    <div className="grid h-[calc(100svh-8rem)] min-h-[480px] overflow-hidden rounded-xl border border-border bg-card md:grid-cols-[300px_1fr]">
      <aside className="hidden flex-col border-r border-border md:flex">
        <div className="p-4">
          <label className="relative block">
            <span className="sr-only">Search messages</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search messages..."
              className="h-9 w-full rounded-lg border border-input bg-muted/60 pl-9 pr-3 text-sm outline-none focus:border-primary"
            />
          </label>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {visibleConversations.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setActiveId(c.id)}
                aria-current={c.id === activeId}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-3 text-left',
                  c.id === activeId ? 'bg-secondary' : 'hover:bg-muted',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{c.name}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{c.time}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{c.preview}</span>
                </span>
                {c.unread > 0 && c.id !== activeId && (
                  <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                    {c.unread}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-w-0 flex-col" aria-label={active ? `Conversation with ${active.name}` : 'Conversation'}>
        {active && (
          <header className="flex items-center gap-3 border-b border-border px-5 py-3">
            <p className="text-sm font-semibold">{active.name}</p>
          </header>
        )}

        <ol className="flex flex-1 flex-col gap-4 overflow-y-auto bg-muted/40 p-5">
          {error && <li role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</li>}
          {liveError && <li role="status" className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">Live updates reconnecting: {liveError}</li>}
          {!active && !error && <li className="m-auto text-sm text-muted-foreground">No conversations yet.</li>}
          {messages.length === 0 && (
            <li className="m-auto text-sm text-muted-foreground">No messages yet. Say hello!</li>
          )}
          {messages.map((m) => (
            <li key={m.id} className={cn('flex max-w-[75%] flex-col gap-1', m.from === 'me' ? 'self-end items-end' : 'self-start')}>
              {m.text.trim() && (
                <p
                  className={cn(
                    'rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
                    m.from === 'me' ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm bg-white text-foreground',
                  )}
                >
                  {m.text.trim()}
                </p>
              )}
              {m.attachment && (
                <button
                  type="button"
                  onClick={() => void downloadAttachment(m)}
                  className="max-w-full truncate rounded-lg border border-border bg-card px-3 py-2 text-left text-xs font-medium text-primary underline-offset-2 hover:underline"
                >
                  {m.attachment.name} ({Math.ceil(m.attachment.size / 1024)} KB)
                </button>
              )}
              <span className="text-[11px] text-muted-foreground">{m.time}</span>
            </li>
          ))}
        </ol>

        <form
          className="flex items-center gap-2 border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <input
            ref={attachmentInput}
            type="file"
            accept=".png,.jpg,.jpeg,.pdf"
            className="sr-only"
            onChange={(event) => setAttachment(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            aria-label="Attach a PNG, JPEG, or PDF file"
            title="Attach a PNG, JPEG, or PDF file (max 10MB)"
            disabled={!active || sending}
            onClick={() => attachmentInput.current?.click()}
            className="rounded-md p-2 text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <Paperclip className="size-4" />
          </button>
          <label htmlFor="message" className="sr-only">
            Type a message
          </label>
          <input
            id="message"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={!active}
            placeholder={attachment ? `Attached: ${attachment.name}` : 'Type a message...'}
            className="h-10 flex-1 rounded-lg border border-input px-3 text-sm outline-none focus:border-primary"
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!active || sending || (!draft.trim() && !attachment)}
            className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Send className="size-4" />
          </button>
        </form>
      </section>
    </div>
  )
}
