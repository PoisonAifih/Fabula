import type { FsAdapter } from './types'

export function isBusyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  const code = (err as { code?: string } | null)?.code ?? ''
  return /EBUSY|EACCES|EPERM|sharing violation|os error 32|os error 33|locked/i.test(`${code} ${msg}`)
}

export function fabulaCopyPath(path: string): string {
  const i = path.lastIndexOf('.')
  if (i <= 0 || i < Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))) {
    return `${path} (Fabula copy)`
  }
  return `${path.slice(0, i)} (Fabula copy)${path.slice(i)}`
}

export function tmpPath(path: string): string {
  return `${path}.tmp`
}

export type AtomicWriteOpts = {
  fs: FsAdapter
  path: string
  data: Uint8Array | string
  retries?: number
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  onRetry?: (err: unknown, attempt: number) => void
}

export async function writeAtomic(opts: AtomicWriteOpts): Promise<{ path: string; usedCopy: boolean }> {
  const retries = opts.retries ?? 5
  const backoff = opts.backoffMs ?? 400
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  const target = opts.path

  const writePayload = async (dest: string) => {
    if (typeof opts.data === 'string') await opts.fs.writeText(dest, opts.data)
    else await opts.fs.writeBytes(dest, opts.data)
  }

  const attempt = async (dest: string) => {
    const t = tmpPath(dest)
    try {
      if (await opts.fs.exists(t)) await opts.fs.remove(t)
    } catch { /* */ }
    await writePayload(t)
    try {
      if (await opts.fs.exists(dest)) await opts.fs.remove(dest)
    } catch { /* */ }
    await opts.fs.rename(t, dest)
  }

  let lastErr: unknown
  for (let i = 0; i < retries; i++) {
    try {
      await attempt(target)
      return { path: target, usedCopy: false }
    } catch (e) {
      lastErr = e
      opts.onRetry?.(e, i + 1)
      if (!isBusyError(e) && i === 0) {
        /* still retry a couple times for flaky fs */
      }
      await sleep(backoff * (i + 1))
    }
  }

  const copy = fabulaCopyPath(target)
  try {
    await attempt(copy)
    return { path: copy, usedCopy: true }
  } catch (e) {
    throw lastErr ?? e
  }
}
