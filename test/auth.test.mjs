import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authConfig, createAuth, parseCookies } from '../bridge/auth.mjs'

test('sign-in is off without a password', () => {
  const auth = createAuth(authConfig({}))
  assert.equal(auth.authorised({ headers: {} }), true)
})

test('a session cookie is required, and must be genuine', async () => {
  const auth = createAuth(authConfig({ JARVIS_PASSWORD: 'pw', JARVIS_SESSION_SECRET: 's' }))
  assert.equal(auth.authorised({ headers: {} }), false)

  // Sign in through the real handler.
  const body = 'password=pw'
  const req = {
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
    socket: {},
    async *[Symbol.asyncIterator]() {
      yield body
    },
  }
  let headers
  const res = { writeHead: (_s, h) => (headers = h), end: () => {} }
  await auth.login(req, res)
  const cookie = headers['set-cookie']
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/)
  const token = parseCookies(cookie.split(';')[0]).jarvis_session
  assert.equal(auth.authorised({ headers: { cookie: `jarvis_session=${token}` } }), true)
  assert.equal(auth.authorised({ headers: { cookie: `jarvis_session=${token}x` } }), false)

  const other = createAuth(authConfig({ JARVIS_PASSWORD: 'pw', JARVIS_SESSION_SECRET: 'different' }))
  assert.equal(other.authorised({ headers: { cookie: `jarvis_session=${token}` } }), false)
})
