import { SignJWT, jwtVerify } from 'jose'
import { env } from './env.js'

const enc = new TextEncoder()

export type OwnerClaims = {
  sub: 'owner'
  login: string
}

export async function signOwnerToken(login: string): Promise<string> {
  return new SignJWT({ login })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('owner')
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(enc.encode(env.jwtSecret))
}

export async function verifyOwnerToken(token: string): Promise<OwnerClaims> {
  const { payload } = await jwtVerify(token, enc.encode(env.jwtSecret), {
    algorithms: ['HS256'],
  })
  if (payload.sub !== 'owner') throw new Error('invalid subject')
  const login = typeof payload.login === 'string' ? payload.login : ''
  if (!login) throw new Error('missing login')
  return { sub: 'owner', login }
}

type DeviceStart = {
  user_code: string
  verification_uri: string
  device_code: string
  interval: number
  expires_in: number
}

export async function githubDeviceStart(): Promise<DeviceStart> {
  const body = new URLSearchParams({
    client_id: env.githubClientId,
    scope: '',
  })
  const res = await fetch('https://github.com/login/device/code', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  const data = (await res.json()) as Record<string, unknown>
  if (!res.ok || typeof data.device_code !== 'string') {
    throw new Error(
      typeof data.error_description === 'string'
        ? data.error_description
        : 'device start failed',
    )
  }
  return {
    user_code: String(data.user_code),
    verification_uri: String(data.verification_uri),
    device_code: String(data.device_code),
    interval: Number(data.interval ?? 5),
    expires_in: Number(data.expires_in ?? 900),
  }
}

type PollOk = { status: 'ok'; token: string }
type PollPending = { status: 'pending' | 'slow_down' }
type PollDenied = { status: 'denied' }

export async function githubDevicePoll(
  deviceCode: string,
): Promise<PollOk | PollPending | PollDenied> {
  const body = new URLSearchParams({
    client_id: env.githubClientId,
    device_code: deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  })
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  const data = (await res.json()) as Record<string, unknown>

  if (data.error === 'authorization_pending') {
    return { status: 'pending' }
  }
  if (data.error === 'slow_down') {
    return { status: 'slow_down' }
  }
  if (typeof data.access_token !== 'string') {
    const err = new Error(
      typeof data.error_description === 'string'
        ? data.error_description
        : typeof data.error === 'string'
          ? data.error
          : 'device poll failed',
    )
    ;(err as Error & { status: number }).status = 400
    throw err
  }

  const ghToken = data.access_token
  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${ghToken}`,
      'User-Agent': 'fabula-server',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  const user = (await userRes.json()) as { id?: number; login?: string }
  if (!userRes.ok || typeof user.id !== 'number') {
    throw new Error('github user lookup failed')
  }

  // numeric id only — never compare login names
  if (user.id !== env.ownerGithubId) {
    return { status: 'denied' }
  }

  const token = await signOwnerToken(
    typeof user.login === 'string' ? user.login : 'owner',
  )
  return { status: 'ok', token }
}
