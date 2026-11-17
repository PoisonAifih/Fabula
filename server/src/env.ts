import 'dotenv/config'

function required(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`missing env ${name}`)
  return v
}

function int(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Error(`invalid int env ${name}`)
  return n
}

const defaultOrigins =
  'https://poisonaifih.github.io,tauri://localhost,http://tauri.localhost,http://localhost:5173'

export const env = {
  port: int('PORT', 8787),
  ownerGithubId: Number(required('OWNER_GITHUB_ID')),
  githubClientId: required('GITHUB_CLIENT_ID'),
  jwtSecret: required('JWT_SECRET'),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? defaultOrigins)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  d1GatewayUrl: required('D1_GATEWAY_URL').replace(/\/$/, ''),
  d1GatewaySecret: required('D1_GATEWAY_SECRET'),
  // 2 stmts/record + 1 final SELECT; free D1 ~50 stmts/invocation → default 24
  syncPushMax: int('SYNC_PUSH_MAX', 24),
  trustProxy: process.env.TRUST_PROXY === '1',
}

if (!Number.isInteger(env.ownerGithubId) || env.ownerGithubId <= 0) {
  throw new Error('OWNER_GITHUB_ID must be a positive integer')
}
if (env.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters')
}
