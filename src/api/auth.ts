import { apiBaseUrl } from './config'

const TOKEN_KEY = 'fabula.ownerToken'

export type OwnerMe = { owner: true; login: string }

export type DeviceStart = {
  user_code: string
  verification_uri: string
  device_code: string
  interval: number
  expires_in: number
}

export type DevicePoll =
  | { status: 'ok'; token: string }
  | { status: 'pending' | 'slow_down' }
  | { status: 'denied' }

export function readOwnerToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function writeOwnerToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch { /* storage unavailable */ }
}

export function clearOwnerToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage unavailable */ }
}

async function apiFetch(path: string, init: RequestInit = {}) {
  const base = apiBaseUrl()
  if (!base) throw new Error('API not configured')
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json')
  }
  const token = readOwnerToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  return fetch(`${base}${path}`, { ...init, headers })
}

export async function fetchMe(): Promise<OwnerMe | null> {
  const token = readOwnerToken()
  if (!token || !apiBaseUrl()) return null
  const res = await apiFetch('/auth/me')
  if (res.status === 401) {
    clearOwnerToken()
    return null
  }
  if (!res.ok) throw new Error(`auth/me failed (${res.status})`)
  return res.json() as Promise<OwnerMe>
}

export async function startDeviceFlow(): Promise<DeviceStart> {
  const res = await apiFetch('/auth/device/start', { method: 'POST', body: '{}' })
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error || `start failed (${res.status})`)
  }
  return res.json() as Promise<DeviceStart>
}

export async function pollDeviceFlow(deviceCode: string): Promise<DevicePoll> {
  const res = await apiFetch('/auth/device/poll', {
    method: 'POST',
    body: JSON.stringify({ device_code: deviceCode }),
  })
  if (res.status === 403) return { status: 'denied' }
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error || `poll failed (${res.status})`)
  }
  return res.json() as Promise<DevicePoll>
}

export { apiFetch }
