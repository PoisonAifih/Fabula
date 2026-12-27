import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { formatSyncPill, useOwnerState, useSyncStatus } from '../api/owner'
import {
  disconnectGoogleDocs, DRIVE_APPDATA_SCOPE, getGoogleClientId, getGoogleProfile,
  getGoogleRemembered, googleSilentRefreshFailed, hasGoogleScope, isGoogleSessionKnown,
  isTauriShell, subscribeGoogleAuth,
} from '../gdocs/auth'
import { friendlyGoogleError } from '../gdocs/friendlyError'
import { settingsLinkState } from '../lib/navBack'
import { inPhoneApp } from '../lib/phoneApp'
import { connectDriveSync } from '../sync/connectDrive'
import { syncEngine } from '../sync/engine'
import { getStorageProviderId, setStorageProviderId } from '../sync/settings'
import Button from '../ui/Button'
import Menu, { MenuItem } from '../ui/Menu'
import './AccountChip.css'

export default function AccountChip() {
  const location = useLocation()
  const navigate = useNavigate()
  const state = settingsLinkState(location.pathname, location.search)
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const [, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failedPhoto, setFailedPhoto] = useState('')
  useEffect(() => subscribeGoogleAuth(() => refresh(n => n + 1)), [])

  const provider = getStorageProviderId()
  const available = !!getGoogleClientId() && !isTauriShell()
  const reconnect = provider === 'gdrive' && googleSilentRefreshFailed()
  const signedIn = isGoogleSessionKnown() && hasGoogleScope(DRIVE_APPDATA_SCOPE)
  const profile = getGoogleProfile()
  const email = profile?.email || getGoogleRemembered()?.loginHint
  const name = profile?.name.split(/\s+/)[0] || email?.split('@')[0] || 'Google account'
  const status = provider === 'local' ? 'Saved on this device'
    : provider === 'gdrive' && sync.kind === 'idle' && sync.detail
      ? sync.detail : formatSyncPill(owner, sync) || 'Waiting to sync'
  const dot = sync.kind === 'syncing' ? 'busy'
    : sync.kind === 'idle' && sync.lastAt && provider !== 'local' ? 'synced' : 'attention'

  async function connect() {
    if (!available) {
      navigate('/settings', { state })
      return
    }
    setBusy(true)
    try { await connectDriveSync() }
    catch (error) { window.alert(friendlyGoogleError(error).headline) }
    finally { setBusy(false) }
  }

  function signOut() {
    if (!window.confirm('Log out? Your stories stay on this device. Sync stops until you log in again.')) return
    if (getStorageProviderId() === 'gdrive') {
      setStorageProviderId('local')
      syncEngine.onSignedOut()
    }
    disconnectGoogleDocs()
  }

  // Google log in does not work inside the phone app.
  if (inPhoneApp) return null

  if (!signedIn || reconnect || busy) {
    return (
      <Button className="account-chip" disabled={busy}
        title={!available ? 'Google log in is unavailable here. Open Save your work for backup options.' : reconnect ? 'Log in again (1 click)' : 'Connect Google Drive'}
        onClick={() => void connect()}>
        {!available ? 'Log in unavailable' : busy ? 'Connecting…' : reconnect ? 'Log in again' : 'Log in'}
      </Button>
    )
  }

  return (
    <Menu
      label="Account"
      trigger={(props) => (
        <Button {...props} className="account-chip" title={status}>
          <span className="account-avatar" aria-hidden="true">
            {profile?.picture && failedPhoto !== profile.picture
              ? <img alt="" referrerPolicy="no-referrer" src={profile.picture} onError={() => setFailedPhoto(profile.picture)} />
              : name[0].toUpperCase()}
          </span>
          <span className="account-name">{name}</span>
          <span className={'account-dot ' + dot} role="img" aria-label={status} />
        </Button>
      )}
    >
      <strong>{email || name}</strong>
      {owner.status === 'signed_in' && <small>Owner server: logged in</small>}
      <small aria-live="polite">{status}</small>
      <MenuItem disabled={sync.kind === 'syncing' || provider === 'local'}
        onClick={() => void syncEngine.syncNow()}>Sync now</MenuItem>
      <Link role="menuitem" className="ui-menu-item" to="/settings" state={state}>Storage &amp; backup</Link>
      <Link role="menuitem" className="ui-menu-item" to="/help" state={state}>Help</Link>
      <MenuItem onClick={signOut}>Log out</MenuItem>
    </Menu>
  )
}
