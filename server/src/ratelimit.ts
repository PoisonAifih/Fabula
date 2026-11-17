type Bucket = { count: number; resetAt: number }

const windows = new Map<string, Bucket>()
const WINDOW_MS = 60_000
const LIMIT = 20

function prune(now: number) {
  for (const [ip, bucket] of windows) {
    if (now >= bucket.resetAt) windows.delete(ip)
  }
}

export function rateLimit(ip: string): boolean {
  const now = Date.now()
  prune(now)
  let bucket = windows.get(ip)
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + WINDOW_MS }
    windows.set(ip, bucket)
  }
  bucket.count++
  return bucket.count <= LIMIT
}

export function clientIp(
  headers: Headers,
  remoteAddr: string | undefined,
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const xff = headers.get('x-forwarded-for')
    if (xff) {
      const first = xff.split(',')[0]?.trim()
      if (first) return first
    }
  }
  return remoteAddr || 'unknown'
}
