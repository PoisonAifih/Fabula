// VPS API: owner GitHub Device Flow -> JWT; sync via D1 gateway.
// Setup notes live in .env.example (OAuth Device Flow, OWNER_GITHUB_ID, HTTPS, systemd).

import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { githubDevicePoll, githubDeviceStart } from './auth.js'
import { env } from './env.js'
import { requireOwner, type AppVars } from './middleware.js'
import { clientIp, rateLimit } from './ratelimit.js'
import { syncLimits, syncPull, syncPush, type PushRecord } from './sync.js'

const app = new Hono<AppVars>()

app.use(
  '*',
  cors({
    origin: (origin) => (env.allowedOrigins.includes(origin) ? origin : null),
    allowHeaders: ['Authorization', 'Content-Type'],
    allowMethods: ['GET', 'POST', 'OPTIONS'],
  }),
)

app.get('/health', (c) => c.json({ ok: true }))

app.use('/auth/*', bodyLimit({ maxSize: 64 * 1024 }))
app.use('/sync/push', bodyLimit({ maxSize: 8 * 1024 * 1024 }))

app.use('/auth/*', async (c, next) => {
  let remote: string | undefined
  try {
    remote = getConnInfo(c).remote.address
  } catch {
    remote = undefined
  }
  const ip = clientIp(c.req.raw.headers, remote, env.trustProxy)
  if (!rateLimit(ip)) {
    return c.json({ error: 'rate limited' }, 429)
  }
  await next()
})

app.post('/auth/device/start', async (c) => {
  try {
    const started = await githubDeviceStart()
    return c.json(started)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'start failed'
    return c.json({ error: message }, 502)
  }
})

app.post('/auth/device/poll', async (c) => {
  let body: { device_code?: string }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  if (!body.device_code || typeof body.device_code !== 'string') {
    return c.json({ error: 'device_code required' }, 400)
  }
  try {
    const result = await githubDevicePoll(body.device_code)
    if (result.status === 'denied') {
      return c.json({ status: 'denied' }, 403)
    }
    return c.json(result)
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502
    const message = err instanceof Error ? err.message : 'poll failed'
    return c.json({ error: message }, status as 400 | 502)
  }
})

app.get('/auth/me', requireOwner, (c) => {
  const owner = c.get('owner')
  return c.json({ owner: true, login: owner.login })
})

app.get('/sync/limits', requireOwner, (c) => c.json(syncLimits()))

app.post('/sync/push', requireOwner, async (c) => {
  let body: { records?: PushRecord[] }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  if (!Array.isArray(body.records)) {
    return c.json({ error: 'records array required' }, 400)
  }
  try {
    const result = await syncPush(body.records)
    return c.json(result)
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502
    const message = err instanceof Error ? err.message : 'push failed'
    const pushMax = (err as { pushMax?: number }).pushMax
    if (pushMax !== undefined) {
      return c.json({ error: message, pushMax }, status as 400)
    }
    return c.json({ error: message }, status as 400 | 502)
  }
})

app.get('/sync/pull', requireOwner, async (c) => {
  const since = Number(c.req.query('since') ?? '0')
  const limit = Number(c.req.query('limit') ?? '1000')
  try {
    const result = await syncPull(since, limit)
    return c.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'pull failed'
    return c.json({ error: message }, 502)
  }
})

const port = env.port
console.log(`fabula-server listening on :${port}`)

serve({ fetch: app.fetch, port })
