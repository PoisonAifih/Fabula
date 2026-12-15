/** Minimal AWS SigV4 (S3) signing via WebCrypto / Node crypto. */

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  return [...u8].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function asBufferSource(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    return toHex(await crypto.subtle.digest('SHA-256', asBufferSource(bytes)))
  }
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update(bytes).digest('hex')
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const keyBytes = key instanceof Uint8Array ? key : new Uint8Array(key)
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      asBufferSource(keyBytes),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    return crypto.subtle.sign('HMAC', cryptoKey, asBufferSource(new TextEncoder().encode(data)))
  }
  const { createHmac } = await import('node:crypto')
  const out = createHmac('sha256', Buffer.from(keyBytes)).update(data).digest()
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer
}

async function getSigningKey(
  secret: string,
  datestamp: string,
  region: string,
  service: string,
): Promise<ArrayBuffer> {
  const kDate = await hmac(new TextEncoder().encode('AWS4' + secret), datestamp)
  const kRegion = await hmac(kDate, region)
  const kService = await hmac(kRegion, service)
  return hmac(kService, 'aws4_request')
}

export type SignOpts = {
  method: string
  /** Full URL */
  url: string
  region: string
  service?: string
  accessKeyId: string
  secretAccessKey: string
  headers?: Record<string, string>
  body?: string | Uint8Array
  /** YYYYMMDDTHHMMSSZ */
  now?: Date
}

export async function signAwsRequest(opts: SignOpts): Promise<Record<string, string>> {
  const service = opts.service ?? 's3'
  const url = new URL(opts.url)
  const now = opts.now ?? new Date()
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const datestamp = amzDate.slice(0, 8)

  const payloadHash = await sha256Hex(opts.body ?? '')
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(opts.headers ?? {}),
  }

  const signedHeaderKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort()
  const signedHeaders = signedHeaderKeys.join(';')
  const canonicalHeaders = signedHeaderKeys
    .map((k) => {
      const v = Object.entries(headers).find(([hk]) => hk.toLowerCase() === k)?.[1] ?? ''
      return `${k}:${v.trim().replace(/\s+/g, ' ')}\n`
    })
    .join('')

  const canonicalQuery = [...url.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')

  const canonicalUri = url.pathname.split('/').map((p) => encodeURIComponent(decodeURIComponent(p))).join('/') || '/'

  const canonicalRequest = [
    opts.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const credentialScope = `${datestamp}/${opts.region}/${service}/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')

  const signingKey = await getSigningKey(opts.secretAccessKey, datestamp, opts.region, service)
  const signature = toHex(await hmac(signingKey, stringToSign))

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  return {
    ...headers,
    Authorization: authorization,
  }
}

export { sha256Hex }
