import type { SyncProvider } from './provider'

/** Local-only: no remote. */
export function createLocalProvider(): SyncProvider {
  return {
    id: 'local',
    label: 'Local only',
    isConfigured: () => true,
    async connect() { /* */ },
    async disconnect() { /* */ },
    async listManifest() { return null },
    async getFile() { return null },
    async putFile() { return {} },
    async deleteFile() { /* */ },
  }
}
