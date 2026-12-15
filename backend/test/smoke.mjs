import { createApp } from '../app.mjs'
import { MemoryStore } from '../data/store.mjs'

const store = new MemoryStore()
const app = createApp({ store })
const server = app.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}/api`
  let pass = 0
  let fail = 0

  function check(label, actual, expected) {
    if (actual === expected) {
      console.log(`  ✔ ${label}`)
      pass++
    } else {
      console.error(`  ✖ ${label} — got ${actual}, expected ${expected}`)
      fail++
    }
  }

  // 1. Signup
  const su = await fetch(`${base}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Test User', email: 'test@test.com', password: 'password123' }),
  })
  const { token } = await su.json()
  const authHeader = { authorization: `Bearer ${token}` }

  // 2. GET /auth/me
  const me = await fetch(`${base}/auth/me`, { headers: authHeader })
  const meBody = await me.json()
  check('GET /auth/me status', me.status, 200)
  check('GET /auth/me name', meBody.name, 'Test User')

  // 3. PATCH /auth/me
  const up = await fetch(`${base}/auth/me`, {
    method: 'PATCH',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Updated Name' }),
  })
  const upBody = await up.json()
  check('PATCH /auth/me status', up.status, 200)
  check('PATCH /auth/me name', upBody.name, 'Updated Name')

  // 4. GET /templates/:id/reviews (public)
  const rv = await fetch(`${base}/templates/luxury-watches/reviews`)
  const rvBody = await rv.json()
  check('GET /templates/luxury-watches/reviews status', rv.status, 200)
  check('GET reviews is array', Array.isArray(rvBody), true)

  // 5. POST /templates/:id/reviews without purchase (should 403)
  const nopur = await fetch(`${base}/templates/luxury-watches/reviews`, {
    method: 'POST',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ rating: 5, comment: 'great' }),
  })
  check('POST review without purchase (403)', nopur.status, 403)

  // 6. POST /templates/:id/reviews after purchase
  // First create a free-template order
  const orderRes = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ templateId: 'foodie-portfolio', paymentMethod: 'card' }),
  })
  check('Create free order', orderRes.status, 201)

  const reviewRes = await fetch(`${base}/templates/foodie-portfolio/reviews`, {
    method: 'POST',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ rating: 4, comment: 'Awesome free template!' }),
  })
  const reviewBody = await reviewRes.json()
  check('POST review after purchase (201)', reviewRes.status, 201)
  check('Review rating saved', reviewBody.rating, 4)

  // 7. Rating should update template
  const tpl = await fetch(`${base}/templates/foodie-portfolio`)
  const tplBody = await tpl.json()
  check('Template rating updated', tplBody.rating, 4)
  check('Template review count', tplBody.reviews, 1)

  // 8. DELETE review
  const del = await fetch(`${base}/templates/foodie-portfolio/reviews/mine`, {
    method: 'DELETE',
    headers: authHeader,
  })
  check('DELETE review (204)', del.status, 204)

  // 9. change-password with wrong current password (401)
  const cp = await fetch(`${base}/auth/me/change-password`, {
    method: 'POST',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'wrongpass', newPassword: 'newpass123' }),
  })
  check('change-password wrong (401)', cp.status, 401)

  // 10. change-password with correct password (200)
  const cp2 = await fetch(`${base}/auth/me/change-password`, {
    method: 'POST',
    headers: { ...authHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'password123', newPassword: 'newpass999' }),
  })
  check('change-password correct (200)', cp2.status, 200)

  // 11. DELETE /auth/me
  const del2 = await fetch(`${base}/auth/me`, { method: 'DELETE', headers: authHeader })
  check('DELETE /auth/me (204)', del2.status, 204)

  // 12. After delete, session should be invalid
  const me2 = await fetch(`${base}/auth/me`, { headers: authHeader })
  check('After delete, session invalid (401)', me2.status, 401)

  console.log(`\nSmoke: ${pass} passed, ${fail} failed`)
  server.close(() => process.exit(fail > 0 ? 1 : 0))
})
