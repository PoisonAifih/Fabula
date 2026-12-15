import { apiEnabled } from '../api/config'
import { readOwnerToken } from '../api/auth'
import type { SyncProvider } from './provider'

/** Owner/D1 marker provider — engine uses the existing pull/push path when this is active. */
export function createOwnerProvider(): SyncProvider {
  return {
    id: 'owner',
    label: 'Owner server',
    isConfigured: () => apiEnabled() && !!readOwnerToken(),
    async connect() { /* GitHub device flow lives in Settings */ },
    async disconnect() { /* signOutOwner */ },
    async listManifest() {
      throw new Error('Owner sync uses the API, not files')
    },
    async getFile() {
      throw new Error('Owner sync uses the API, not files')
    },
    async putFile() {
      throw new Error('Owner sync uses the API, not files')
    },
    async deleteFile() {
      throw new Error('Owner sync uses the API, not files')
    },
  }
}
