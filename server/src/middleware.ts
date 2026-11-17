import { createMiddleware } from 'hono/factory'
import { verifyOwnerToken, type OwnerClaims } from './auth.js'

export type AppVars = {
  Variables: {
    owner: OwnerClaims
  }
}

export const requireOwner = createMiddleware<AppVars>(async (c, next) => {
  const header = c.req.header('Authorization') ?? ''
  if (!header.startsWith('Bearer ')) {
    return c.json({ error: 'unauthorized' }, 401)
  }
  try {
    const owner = await verifyOwnerToken(header.slice(7))
    c.set('owner', owner)
    await next()
  } catch {
    return c.json({ error: 'unauthorized' }, 401)
  }
})
