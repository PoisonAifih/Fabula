export type PutFileOpts = {
  ifMatch?: string
}

export type SyncProvider = {
  id: string
  label: string
  isConfigured(): boolean
  connect(): Promise<void>
  disconnect(): Promise<void>
  needsFullUpload?(): boolean
  listManifest(): Promise<string | null>
  getFile(key: string): Promise<{ body: string; etag?: string } | null>
  putFile(
    key: string,
    data: string | Uint8Array,
    opts?: PutFileOpts,
  ): Promise<{ etag?: string }>
  deleteFile(key: string): Promise<void>
}

export type ProviderId = 'local' | 'owner' | 'gdrive' | 's3'
