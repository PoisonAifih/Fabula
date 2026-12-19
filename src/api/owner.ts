import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { apiEnabled } from './config'
import {
  clearOwnerToken, fetchMe, pollDeviceFlow, readOwnerToken,
  startDeviceFlow, writeOwnerToken, type DeviceStart,
} from './auth'
import { syncEngine } from '../sync/engine'

export type OwnerState =
  | { status: 'disabled' }
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'signed_in'; login: string }
  | { status: 'error'; message: string }

let cached: OwnerState = apiEnabled() ? { status: 'loading' } : { status: 'disabled' }
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

function setCached(next: OwnerState) {
  cached = next
  emit()
}

export async function refreshOwner() {
  if (!apiEnabled()) {
    setCached({ status: 'disabled' })
    return cached
  }
  if (!readOwnerToken()) {
    setCached({ status: 'signed_out' })
    syncEngine.onSignedOut()
    return cached
  }
  try {
    const me = await fetchMe()
    if (!me) {
      setCached({ status: 'signed_out' })
      syncEngine.onSignedOut()
      return cached
    }
    setCached({ status: 'signed_in', login: me.login })
    syncEngine.startIfSignedIn()
    return cached
  } catch (e) {
    setCached({
      status: 'error',
      message: e instanceof Error ? e.message : 'Could not reach server',
    })
    return cached
  }
}

export function signOutOwner() {
  clearOwnerToken()
  syncEngine.onSignedOut()
  setCached({ status: 'signed_out' })
}

export function useOwnerState() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => { listeners.delete(cb) }
    },
    () => cached,
    () => cached,
  )
}

export function useOwnerBootstrap() {
  useEffect(() => {
    void refreshOwner()
  }, [])
}

export type DeviceFlowState =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'pending'; started: DeviceStart; message?: string }
  | { phase: 'denied' }
  | { phase: 'error'; message: string }
  | { phase: 'done' }

export function useDeviceFlow() {
  const [state, setState] = useState<DeviceFlowState>({ phase: 'idle' })

  const cancel = useCallback(() => {
    setState({ phase: 'idle' })
  }, [])

  const start = useCallback(async () => {
    setState({ phase: 'starting' })
    try {
      const started = await startDeviceFlow()
      setState({ phase: 'pending', started })
      const expiresAt = Date.now() + started.expires_in * 1000
      let interval = Math.max(1, started.interval) * 1000

      const tick = async () => {
        if (Date.now() > expiresAt) {
          setState({ phase: 'error', message: 'Code expired. Try again.' })
          return
        }
        try {
          const result = await pollDeviceFlow(started.device_code)
          if (result.status === 'ok') {
            writeOwnerToken(result.token)
            await refreshOwner()
            await syncEngine.onSignedIn()
            setState({ phase: 'done' })
            return
          }
          if (result.status === 'denied') {
            setState({ phase: 'denied' })
            return
          }
          if (result.status === 'slow_down') {
            interval = Math.min(interval + 1000, 15_000)
          }
          setState({ phase: 'pending', started })
          window.setTimeout(() => { void tick() }, interval)
        } catch (e) {
          setState({
            phase: 'error',
            message: e instanceof Error ? e.message : 'Poll failed',
          })
        }
      }
      window.setTimeout(() => { void tick() }, interval)
    } catch (e) {
      setState({
        phase: 'error',
        message: e instanceof Error ? e.message : 'Could not start sign-in',
      })
    }
  }, [])

  return { state, start, cancel }
}

export function useSyncStatus() {
  return useSyncExternalStore(
    (cb) => syncEngine.subscribe(cb),
    () => syncEngine.getStatus(),
    () => syncEngine.getStatus(),
  )
}

export function formatSyncPill(
  owner: OwnerState,
  sync: ReturnType<typeof syncEngine.getStatus>,
): string {
  if (sync.kind === 'syncing') return 'Syncing…'
  if (sync.kind === 'offline') return 'Offline — changes saved locally'
  if (sync.kind === 'needs-sign-in') return 'Sign in to keep syncing'
  if (sync.kind === 'error') return 'Could not sync. Open Settings for details.'
  if (owner.status === 'signed_in' || sync.lastAt) {
    if (sync.lastAt) {
      const mins = Math.max(0, Math.round((Date.now() - sync.lastAt) / 60000))
      if (mins <= 0) return 'All changes synced'
      return `Synced · ${mins}m ago`
    }
    if (owner.status === 'signed_in') return 'All changes synced'
  }
  return ''
}
