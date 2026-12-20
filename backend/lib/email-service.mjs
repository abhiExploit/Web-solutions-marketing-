import nodemailer from 'nodemailer'

export function createEmailService({
  host = process.env.SMTP_HOST,
  port = Number(process.env.SMTP_PORT ?? 587),
  user = process.env.SMTP_USER,
  password = process.env.SMTP_PASSWORD,
  from = process.env.EMAIL_FROM,
} = {}) {
  const configuredValues = [host, user, password, from]
  if (!configuredValues.some(Boolean)) return null
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || !password || !from) {
    throw new Error('SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and EMAIL_FROM must all be configured together.')
  }
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: password },
  })

  return {
    async sendPasswordReset({ email, name, code }) {
      await transporter.sendMail({
        from,
        to: email,
        subject: 'Reset your WebSolutions password',
        text: `Hello ${name}, your password reset code is ${code}. It expires in 30 minutes.`,
        html: `<p>Hello ${escapeHtml(name)},</p><p>Your password reset code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px">${escapeHtml(code)}</p><p>This code expires in 30 minutes.</p>`,
      })
    },

    async sendOrderConfirmation({ email, name, order }) {
      const itemLabel = escapeHtml(order.item)
      const amount = order.amount === 0 ? 'Free' : `₹${order.amount.toFixed(2)}`
      await transporter.sendMail({
        from,
        to: email,
        subject: `Order confirmed – ${order.id}`,
        text: `Hello ${name},\n\nYour order for "${order.item}" (${order.id}) has been confirmed.\nAmount: ${amount}\nStatus: ${order.status}\n\nThank you for your purchase!\n\nWebSolutions`,
        html: `<p>Hello ${escapeHtml(name)},</p>
<p>Your order has been confirmed.</p>
<table>
  <tr><td><strong>Order ID</strong></td><td>${escapeHtml(order.id)}</td></tr>
  <tr><td><strong>Item</strong></td><td>${itemLabel}</td></tr>
  <tr><td><strong>Amount</strong></td><td>${escapeHtml(amount)}</td></tr>
  <tr><td><strong>Status</strong></td><td>${escapeHtml(order.status)}</td></tr>
</table>
<p>Thank you for your purchase!</p>
<p>WebSolutions</p>`,
      })
    },

    async sendTemplateStatusUpdate({ email, name, templateName, status }) {
      const approved = status === 'Published'
      const subject = approved
        ? `Your template "${templateName}" has been approved`
        : `Your template "${templateName}" was not approved`
      const body = approved
        ? `Great news! Your template "${templateName}" has been reviewed and published to the marketplace. Buyers can now discover and purchase it.`
        : `We've reviewed your template "${templateName}" and unfortunately it did not meet our marketplace guidelines at this time. You may edit and resubmit it for review.`
      await transporter.sendMail({
        from,
        to: email,
        subject,
        text: `Hello ${name},\n\n${body}\n\nWebSolutions`,
        html: `<p>Hello ${escapeHtml(name)},</p><p>${escapeHtml(body)}</p><p>WebSolutions</p>`,
      })
    },

    async sendNewMessage({ email, name, senderName, conversationId, preview, frontendBaseUrl }) {
      const url = `${frontendBaseUrl}/messages`
      await transporter.sendMail({
        from,
        to: email,
        subject: `New message from ${senderName}`,
        text: `Hello ${name},\n\nYou have a new message from ${senderName}:\n"${preview}"\n\nReply at: ${url}\n\nWebSolutions`,
        html: `<p>Hello ${escapeHtml(name)},</p>
<p>You have a new message from <strong>${escapeHtml(senderName)}</strong>:</p>
<blockquote>${escapeHtml(preview)}</blockquote>
<p><a href="${escapeHtml(url)}">Reply in WebSolutions</a></p>`,
      })
    },
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}
