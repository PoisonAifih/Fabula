import { ensureAppDataToken } from '../gdocs/auth'
import { syncEngine } from './engine'
import { setStorageProviderId } from './settings'

export async function connectDriveSync() {
  await ensureAppDataToken({ interactive: true })
  setStorageProviderId('gdrive')
  syncEngine.startForProvider()
}
