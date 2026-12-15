import { formatSyncPill, useOwnerState, useSyncStatus } from '../api/owner'
import { syncEngine } from '../sync/engine'

export default function SyncPill({ className = '' }: { className?: string }) {
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const label = formatSyncPill(owner, sync)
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
