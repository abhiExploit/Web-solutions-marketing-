export function normalizeMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null

  const text = typeof message.text === 'string' ? message.text.trim() : ''
  const attachment = message.attachment
  const hasAttachment = attachment &&
    typeof attachment === 'object' &&
    typeof attachment.name === 'string' &&
    attachment.name.trim() &&
    Number.isFinite(attachment.size) &&
    attachment.size >= 0

  if (!text && !hasAttachment) return null
  const normalized = { ...message, text }
  if (hasAttachment) normalized.attachment = attachment
  else delete normalized.attachment
  return normalized
}

export function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return []
  const seenIds = new Set()
  return messages
    .map(normalizeMessage)
    .filter((message) => {
      if (!message || seenIds.has(message.id)) return false
      seenIds.add(message.id)
      return true
    })
}
