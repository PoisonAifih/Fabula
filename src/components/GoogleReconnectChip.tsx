import { useEffect, useState } from 'react'
import {
  ensureAppDataToken, googleSilentRefreshFailed, subscribeGoogleAuth,
} from '../gdocs/auth'
import { getStorageProviderId } from '../sync/settings'
import { syncEngine } from '../sync/engine'

export default function GoogleReconnectChip() {
  const [, setTick] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => subscribeGoogleAuth(() => setTick((n) => n + 1)), [])

  const show = googleSilentRefreshFailed() && getStorageProviderId() === 'gdrive'
  if (!show) return null

  return (
    <button
      type="button"
      className="google-reconnect-chip btn"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void ensureAppDataToken({ interactive: true })
          .then(() => syncEngine.startForProvider())
          .finally(() => setBusy(false))
      }}
    >
      {busy ? 'Reconnecting…' : 'Reconnect Google (1 click)'}
    </button>
  )
}
