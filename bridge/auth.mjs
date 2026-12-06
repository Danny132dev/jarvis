/**
 * Sign-in for a JARVIS reachable from the internet.
 *
 * On your own machine the bridge listens on loopback and needs no login. The
 * moment it is hosted somewhere other devices can reach, every request has to
 * prove it is you — the agent behind it can read your notes, your GitHub and
 * (with writes on) change things. So:
 *
 *   JARVIS_PASSWORD=...         turns sign-in on. Required to listen on
 *                               anything but loopback.
 *   JARVIS_SESSION_SECRET=...   signs the session cookie. Set it so sessions
 *                               survive a restart; otherwise one is generated.
 *   JARVIS_SESSION_DAYS=30      how long a sign-in lasts.
 *
 * The session is an HMAC-signed cookie — HttpOnly, SameSite=Strict, Secure over
 * HTTPS — so there is no session store to run, and a stolen page script cannot
 * read it. Failed attempts are rate-limited per address.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const COOKIE = 'jarvis_session'

export function authConfig(env = process.env) {
  const password = env.JARVIS_PASSWORD ?? ''
  return {
    enabled: password.length > 0,
    password,
    secret: env.JARVIS_SESSION_SECRET || randomBytes(32).toString('hex'),
    days: Math.max(1, Number(env.JARVIS_SESSION_DAYS) || 30),
  }
}

const b64 = (buf) => Buffer.from(buf).toString('base64url')

function sign(secret, payload) {
  return b64(createHmac('sha256', secret).update(payload).digest())
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  // Compare hashes so a length difference doesn't short-circuit.
  const hx = createHmac('sha256', 'cmp').update(x).digest()
  const hy = createHmac('sha256', 'cmp').update(y).digest()
  return timingSafeEqual(hx, hy) && x.length === y.length
}

export function parseCookies(header = '') {
  const out = {}
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

export function createAuth(cfg = authConfig()) {
  const attempts = new Map() // ip -> { count, until }

  function issue() {
    const exp = Date.now() + cfg.days * 86_400_000
    const payload = `v1.${exp}.${b64(randomBytes(9))}`
    return `${payload}.${sign(cfg.secret, payload)}`
  }

  function valid(token) {
    if (!token) return false
    const i = token.lastIndexOf('.')
    if (i < 0) return false
    const payload = token.slice(0, i)
    if (!safeEqual(token.slice(i + 1), sign(cfg.secret, payload))) return false
    const exp = Number(payload.split('.')[1])
    return Number.isFinite(exp) && exp > Date.now()
  }

  /** True when the request may proceed. Always true when sign-in is off. */
  function authorised(req) {
    if (!cfg.enabled) return true
    return valid(parseCookies(req.headers.cookie)[COOKIE])
  }

  const secure = (req) =>
    req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted)

  function cookie(req, value, maxAge) {
    return [
      `${COOKIE}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAge}`,
      ...(secure(req) ? ['Secure'] : []),
    ].join('; ')
  }

  function clientIp(req) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
    return fwd || req.socket?.remoteAddress || 'unknown'
  }

  /** POST /login with a urlencoded or JSON body. */
  async function login(req, res) {
    const ip = clientIp(req)
    const slot = attempts.get(ip)
    if (slot && slot.until > Date.now()) {
      res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '60' })
      return res.end('Too many attempts. Wait a minute and try again.')
    }
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 4096) return res.writeHead(413).end()
    }
    let password = ''
    try {
      password = req.headers['content-type']?.includes('json')
        ? JSON.parse(body).password
        : new URLSearchParams(body).get('password')
    } catch {
      /* fall through as wrong */
    }
    const wantsJson = req.headers.accept?.includes('json')
    if (!cfg.enabled || !safeEqual(password ?? '', cfg.password)) {
      const next = { count: (slot?.count ?? 0) + 1, until: 0 }
      if (next.count >= 5) next.until = Date.now() + 60_000
      attempts.set(ip, next)
      console.warn(`[auth] failed sign-in from ${ip}`)
      if (wantsJson) {
        res.writeHead(401, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ ok: false }))
      }
      res.writeHead(303, { location: '/login?error=1' })
      return res.end()
    }
    attempts.delete(ip)
    const headers = { 'set-cookie': cookie(req, issue(), cfg.days * 86_400) }
    if (wantsJson) {
      res.writeHead(200, { ...headers, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: true }))
    }
    res.writeHead(303, { ...headers, location: '/' })
    return res.end()
  }

  function logout(req, res) {
    res.writeHead(303, { 'set-cookie': cookie(req, '', 0), location: '/login' })
    res.end()
  }

  function loginPage(res, error = false) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      'x-frame-options': 'DENY',
    })
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>J.A.R.V.I.S. — sign in</title>
<style>
html,body{height:100%;margin:0;background:#01060c;color:#bfefff;font:15px/1.4 ui-sans-serif,system-ui,sans-serif}
body{display:grid;place-items:center;background:radial-gradient(circle at 50% 40%,#06263a 0,#01060c 60%)}
form{width:min(340px,86vw);padding:32px;border:1px solid #1d6f8f;border-radius:14px;background:#03121dcc;box-shadow:0 0 40px #00d0ff22}
h1{margin:0 0 4px;font-size:22px;letter-spacing:.35em;color:#5fe3ff;text-align:center}
p{margin:0 0 22px;text-align:center;color:#6aa9bf;font-size:12px;letter-spacing:.2em}
input{box-sizing:border-box;width:100%;padding:12px 14px;border-radius:8px;border:1px solid #1d6f8f;background:#000c14;color:#dff8ff;font-size:16px}
button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:8px;background:#11b5e4;color:#00131d;font-weight:700;letter-spacing:.2em;cursor:pointer}
.err{color:#ff8a7a;font-size:13px;text-align:center;margin-top:12px}
</style></head><body><form method="post" action="/login">
<h1>J.A.R.V.I.S.</h1><p>AUTHORISATION REQUIRED</p>
<input type="password" name="password" placeholder="Passphrase" autofocus autocomplete="current-password" required>
<button type="submit">SIGN IN</button>
${error ? '<div class="err">Access denied.</div>' : ''}
</form></body></html>`)
  }

  return { cfg, authorised, login, logout, loginPage }
}
