import { ensureAppDataToken } from '../gdocs/auth'
import { syncEngine } from './engine'
import { setStorageProviderId } from './settings'

export async function connectDriveSync() {
  await ensureAppDataToken({ interactive: true })
  setStorageProviderId('gdrive')
  const stop = syncEngine.subscribe(() => {
    const status = syncEngine.getStatus()
    if (status.kind === 'syncing') return
    stop()
    const detail = status.kind === 'idle' ? status.detail
      : 'Could not check Drive. Open Settings to check your connection and try again.'
    if (detail) window.dispatchEvent(new CustomEvent('fabula:drive-result', { detail }))
  })
  syncEngine.startForProvider()
}
