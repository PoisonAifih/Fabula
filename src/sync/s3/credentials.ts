const KEY = 'fabula.storage.s3'

export type S3Credentials = {
  endpoint: string
  region: string
  bucket: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
}

export function emptyS3Credentials(): S3Credentials {
  return {
    endpoint: '',
    region: 'auto',
    bucket: '',
    prefix: 'fabula/',
    accessKeyId: '',
    secretAccessKey: '',
  }
}

export function getS3Credentials(): S3Credentials {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyS3Credentials()
    const j = JSON.parse(raw) as Partial<S3Credentials>
    return { ...emptyS3Credentials(), ...j }
  } catch {
    return emptyS3Credentials()
  }
}

export function setS3Credentials(next: S3Credentials) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch { /* */ }
}

export function clearS3Credentials() {
  try {
    localStorage.removeItem(KEY)
  } catch { /* */ }
}

export function s3Configured(c = getS3Credentials()): boolean {
  return !!(c.endpoint && c.bucket && c.accessKeyId && c.secretAccessKey)
}
