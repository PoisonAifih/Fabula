import { createPortal } from 'react-dom'
import { useEffect, useId, useRef, useState } from 'react'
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
import './AccountChip.css'

export default function AccountChip() {
  const location = useLocation()
  const navigate = useNavigate()
  const state = settingsLinkState(location.pathname, location.search)
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const [, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [failedPhoto, setFailedPhoto] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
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

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    const panel = menu.current
    const button = trigger.current
    if (!open || !panel || !button) return
    function position() {
      if (!panel || !button) return
      const rect = button.getBoundingClientRect()
      panel.style.left = Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + 'px'
      const top = Math.max(8, rect.bottom + 6)
      panel.style.top = top + 'px'
      panel.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px'
    }
    function outside(e: PointerEvent) {
      if (!panel?.contains(e.target as Node) && !button?.contains(e.target as Node)) setOpen(false)
    }
    position()
    panel.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus()
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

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
    close()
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
      <button ref={trigger} type="button" className="btn account-chip" disabled={busy}
        title={!available ? 'Google log in is unavailable here. Open Save your work for backup options.' : reconnect ? 'Log in again (1 click)' : 'Connect Google Drive'}
        onClick={() => void connect()}>
        {!available ? 'Log in unavailable' : busy ? 'Connecting…' : reconnect ? 'Log in again' : 'Log in'}
      </button>
    )
  }

  return (
    <>
      <button ref={trigger} type="button" className="btn account-chip" title={status}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) } }}>
        <span className="account-avatar" aria-hidden="true">
          {profile?.picture && failedPhoto !== profile.picture
            ? <img alt="" referrerPolicy="no-referrer" src={profile.picture} onError={() => setFailedPhoto(profile.picture)} />
            : name[0].toUpperCase()}
        </span>
        <span className="account-name">{name}</span>
        <span className={'account-dot ' + dot} role="img" aria-label={status} />
      </button>
      {open && createPortal(
        <div ref={menu} className="account-menu" id={id} role="menu" aria-label="Account"
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return }
            if (e.key === 'Tab') { e.preventDefault(); close(); return }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)'))
            const index = items.indexOf(e.target as HTMLElement)
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
              : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
            items[next]?.focus()
          }}>
          <strong>{email || name}</strong>
          {owner.status === 'signed_in' && <small>Owner server: logged in</small>}
          <small aria-live="polite">{status}</small>
          <button type="button" role="menuitem" disabled={sync.kind === 'syncing' || provider === 'local'}
            onClick={() => { close(); void syncEngine.syncNow() }}>Sync now</button>
          <Link role="menuitem" to="/settings" state={state}>Storage &amp; backup</Link>
          <Link role="menuitem" to="/help" state={state}>Help</Link>
          <button type="button" role="menuitem" onClick={signOut}>Log out</button>
        </div>, document.body
      )}
    </>
  )
}
