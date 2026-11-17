// D1 gateway: POST /query {sql,params[]} and POST /batch [{sql,params}].
// Server-to-server only. See wrangler.toml for create / migrate / secret / deploy.

export interface Env {
  DB: D1Database
  GATEWAY_SECRET: string
}

type QueryBody = { sql: string; params?: unknown[] }
type BatchBody = QueryBody[]

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const aa = enc.encode(a)
  const bb = enc.encode(b)
  const len = Math.max(aa.length, bb.length)
  let diff = aa.length === bb.length ? 0 : 1
  for (let i = 0; i < len; i++) {
    diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0)
  }
  return diff === 0
}

function unauthorized(): Response {
  return Response.json({ error: 'unauthorized' }, { status: 401 })
}

function checkAuth(req: Request, env: Env): boolean {
  const header = req.headers.get('Authorization') ?? ''
  const prefix = 'Bearer '
  if (!header.startsWith(prefix) || !env.GATEWAY_SECRET) return false
  return timingSafeEqual(header.slice(prefix.length), env.GATEWAY_SECRET)
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== 'POST') {
      return Response.json({ error: 'method not allowed' }, { status: 405 })
    }
    if (!checkAuth(req, env)) return unauthorized()

    const url = new URL(req.url)

    if (url.pathname === '/query') {
      let body: QueryBody
      try {
        body = (await req.json()) as QueryBody
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 })
      }
      if (!body || typeof body.sql !== 'string') {
        return Response.json({ error: 'sql required' }, { status: 400 })
      }
      const params = Array.isArray(body.params) ? body.params : []
      try {
        const result = await env.DB.prepare(body.sql)
          .bind(...params)
          .all()
        return Response.json({ results: result.results, meta: result.meta })
      } catch (err) {
        const message = err instanceof Error ? err.message : 'query failed'
        return Response.json({ error: message }, { status: 400 })
      }
    }

    if (url.pathname === '/batch') {
      let body: BatchBody
      try {
        body = (await req.json()) as BatchBody
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 })
      }
      if (!Array.isArray(body)) {
        return Response.json({ error: 'array required' }, { status: 400 })
      }
      try {
        const stmts = body.map((item) => {
          if (!item || typeof item.sql !== 'string') {
            throw new Error('each item needs sql')
          }
          const params = Array.isArray(item.params) ? item.params : []
          return env.DB.prepare(item.sql).bind(...params)
        })
        const results = await env.DB.batch(stmts)
        return Response.json(
          results.map((r) => ({ results: r.results, meta: r.meta })),
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : 'batch failed'
        return Response.json({ error: message }, { status: 400 })
      }
    }

    return Response.json({ error: 'not found' }, { status: 404 })
  },
}
