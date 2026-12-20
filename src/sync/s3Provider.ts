import { MANIFEST_KEY } from './manifest'
import type { PutFileOpts, SyncProvider } from './provider'
import {
  clearS3Credentials, getS3Credentials, s3Configured, setS3Credentials, type S3Credentials,
} from './s3/credentials'
import { signAwsRequest } from './s3/sigv4'

function joinUrl(endpoint: string, bucket: string, key: string): string {
  const base = endpoint.replace(/\/+$/, '')
  const path = `${bucket}/${key.replace(/^\/+/, '')}`.split('/').map(encodeURIComponent).join('/')
  // path-style: endpoint/bucket/key
  return `${base}/${path}`
}

function objectKey(prefix: string, key: string) {
  const p = prefix.endsWith('/') || !prefix ? prefix : `${prefix}/`
  return `${p}${key.replace(/^\/+/, '')}`
}

export function createS3Provider(getCreds: () => S3Credentials = getS3Credentials): SyncProvider {
  let manifest: { url: string; etag: string; body: string } | undefined
  const provider: SyncProvider = {
    id: 's3',
    label: 'My own bucket',
    isConfigured: () => s3Configured(getCreds()),
    async connect() {
      if (!s3Configured(getCreds())) throw new Error('Fill in bucket credentials first.')
    },
    async disconnect() {
      clearS3Credentials()
    },
    async listManifest() {
      const file = await provider.getFile(MANIFEST_KEY)
      return file?.body ?? null
    },
    async getFile(key: string) {
      const c = getCreds()
      const url = joinUrl(c.endpoint, c.bucket, objectKey(c.prefix, key))
      const headers = await signAwsRequest({
        method: 'GET',
        url,
        region: c.region || 'auto',
        accessKeyId: c.accessKeyId,
        secretAccessKey: c.secretAccessKey,
      })
      const cached = key === MANIFEST_KEY && manifest?.url === url ? manifest : undefined
      if (cached) headers['if-none-match'] = cached.etag
      const res = await fetch(url, { method: 'GET', headers })
      if (cached && res.status === 304) return cached
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`S3 get failed (${res.status})`)
      const body = await res.text()
      const etag = res.headers.get('etag') ?? undefined
      if (key === MANIFEST_KEY && etag) manifest = { url, body, etag }
      return { body, etag }
    },
    async putFile(key: string, data: string | Uint8Array, opts?: PutFileOpts) {
      const c = getCreds()
      const body = typeof data === 'string' ? data : new TextDecoder().decode(data)
      const url = joinUrl(c.endpoint, c.bucket, objectKey(c.prefix, key))
      const extra: Record<string, string> = { 'content-type': 'application/json' }
      if (opts?.ifMatch) extra['if-match'] = opts.ifMatch
      const headers = await signAwsRequest({
        method: 'PUT',
        url,
        region: c.region || 'auto',
        accessKeyId: c.accessKeyId,
        secretAccessKey: c.secretAccessKey,
        headers: extra,
        body,
      })
      const res = await fetch(url, { method: 'PUT', headers, body })
      if (res.status === 412) throw new Error('precondition failed')
      if (!res.ok) throw new Error(`S3 put failed (${res.status})`)
      return { etag: res.headers.get('etag') ?? undefined }
    },
    async deleteFile(key: string) {
      const c = getCreds()
      const url = joinUrl(c.endpoint, c.bucket, objectKey(c.prefix, key))
      const headers = await signAwsRequest({
        method: 'DELETE',
        url,
        region: c.region || 'auto',
        accessKeyId: c.accessKeyId,
        secretAccessKey: c.secretAccessKey,
      })
      const res = await fetch(url, { method: 'DELETE', headers })
      if (res.status !== 404 && !res.ok) throw new Error(`S3 delete failed (${res.status})`)
    },
  }
  return provider
}

export async function testS3Connection(creds: S3Credentials): Promise<void> {
  setS3Credentials(creds)
  const p = createS3Provider(() => creds)
  const probe = '.fabula-probe'
  await p.putFile(probe, JSON.stringify({ ok: true, at: Date.now() }))
  const got = await p.getFile(probe)
  if (!got?.body) throw new Error('Probe read failed')
  await p.deleteFile(probe)
}
