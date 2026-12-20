import { Link } from 'react-router-dom'
import { formatSyncPill, useOwnerState, useSyncStatus } from '../api/owner'
import { syncEngine } from '../sync/engine'
import { getStorageProviderId } from '../sync/settings'

export default function SyncPill({ className = '' }: { className?: string }) {
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const provider = getStorageProviderId()
  if (provider === 'gdrive') return null
  const lastAt = sync.kind === 'idle' ? sync.lastAt : undefined
  const needsSignIn = provider !== 'local' && sync.kind === 'needs-sign-in'
  const label = formatSyncPill(owner, sync)
    || (needsSignIn ? 'Sign in to keep syncing' : '')
    || (provider !== 'local' && sync.kind === 'syncing' ? (sync.detail || 'Syncing…') : '')
    || (provider !== 'local' && lastAt ? 'All changes synced' : '')
  if (!label) return null
  if (needsSignIn) {
    return (
      <Link
        to="/settings"
        className={`sync-pill btn ${className}`.trim()}
        title="Save your work"
      >
        {label}
      </Link>
    )
  }
  return (
    <button
      type="button"
      className={`sync-pill btn ${className}`.trim()}
      title="Sync now"
      onClick={() => void syncEngine.syncNow()}
    >
      {label}
    </button>
  )
}
