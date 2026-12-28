import { readOwnerToken } from '../api/auth'
import { apiEnabled } from '../api/config'
import type { ProviderId } from './provider'

const KEY = 'fabula.storage.provider'
const BACKUP_KEY = 'fabula.storage.lastBackupAt'
const DRIVE_MODE_KEY = 'fabula.storage.driveMode'

export type DriveSyncMode = 'appdata' | 'folder'

export function getStorageProviderId(): ProviderId {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'gdrive' || v === 's3' || v === 'local') return v
    if (v === 'owner' && apiEnabled()) return 'owner'
  } catch { /* */ }
  return 'local'
}

export function setStorageProviderId(id: ProviderId) {
  try {
    if (id === 'owner' && !apiEnabled()) {
      localStorage.setItem(KEY, 'local')
      return
    }
    localStorage.setItem(KEY, id)
  } catch { /* */ }
}

/** The private server is only offered on devices that already use it. */
export function ownerServerInUse(): boolean {
  return apiEnabled() && (!!readOwnerToken() || getStorageProviderId() === 'owner')
}

export function getDriveSyncMode(): DriveSyncMode {
  try {
    return localStorage.getItem(DRIVE_MODE_KEY) === 'folder' ? 'folder' : 'appdata'
  } catch {
    return 'appdata'
  }
}

export function setDriveSyncMode(mode: DriveSyncMode) {
  try {
    localStorage.setItem(DRIVE_MODE_KEY, mode)
  } catch { /* */ }
}

export function getLastBackupAt(): number | null {
  try {
    const n = Number(localStorage.getItem(BACKUP_KEY))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export function setLastBackupAt(at: number) {
  try {
    localStorage.setItem(BACKUP_KEY, String(at))
  } catch { /* */ }
}

export function needsBackupWarning(now = Date.now()): boolean {
  const last = getLastBackupAt()
  if (last == null) return true
  return now - last > 7 * 24 * 60 * 60 * 1000
}
