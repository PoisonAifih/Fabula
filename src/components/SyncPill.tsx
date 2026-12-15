import { formatSyncPill, useOwnerState, useSyncStatus } from '../api/owner'
import { syncEngine } from '../sync/engine'
import { getStorageProviderId } from '../sync/settings'

export default function SyncPill({ className = '' }: { className?: string }) {
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const provider = getStorageProviderId()
  const lastAt = sync.kind === 'idle' ? sync.lastAt : undefined
  const label = formatSyncPill(owner, sync)
    || (provider !== 'local' && sync.kind === 'needs-sign-in' ? 'Sign in to keep syncing' : '')
    || (provider !== 'local' && sync.kind === 'syncing' ? 'Syncing…' : '')
    || (provider !== 'local' && lastAt ? 'All changes synced' : '')
  if (!label) return null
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
