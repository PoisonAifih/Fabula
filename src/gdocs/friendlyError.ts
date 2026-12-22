export type FriendlyGoogleAction = 'backup' | 'reconnect' | 'retry' | 'none'

export type FriendlyGoogleError = {
  headline: string
  detail: string
  action: FriendlyGoogleAction
  actionLabel: string
}

export function friendlyGoogleError(err: unknown): FriendlyGoogleError {
  const detail = err instanceof Error ? err.message : String(err ?? 'Unknown error')
  const m = detail.toLowerCase()

  if (
    /not available on this copy|client id is not configured|oauth client/i.test(detail)
  ) {
    return {
      headline: "Google log in isn't available on this copy of Fabula yet. You can still download a backup.",
      detail,
      action: 'backup',
      actionLabel: 'Download a backup',
    }
  }
  if (/popup|pop-up|blocked|gis load failed|failed to open/i.test(m)) {
    return {
      headline: 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
      detail,
      action: 'retry',
      actionLabel: 'Try again',
    }
  }
  if (/reconnect|silent re-auth|sign-in required|log in required|needs reconnect/i.test(m)) {
    return {
      headline: 'Press Log in again. It takes one click.',
      detail,
      action: 'reconnect',
      actionLabel: 'Log in again',
    }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      headline: 'You appear to be offline. Changes stay on this device until you are back online.',
      detail,
      action: 'retry',
      actionLabel: 'Try again',
    }
  }
  if (/drive api not enabled|missing permission|accessnotconfigured|insufficient/i.test(m)) {
    return {
      headline: 'Google Drive did not allow Fabula to save here. Check Drive access, then try again.',
      detail,
      action: 'retry',
      actionLabel: 'Try again',
    }
  }
  if (/offline|network|failed to fetch/i.test(m)) {
    return {
      headline: 'You appear to be offline. Changes stay on this device until you are back online.',
      detail,
      action: 'retry',
      actionLabel: 'Try again',
    }
  }
  return {
    headline: 'Google log in did not finish. Try again.',
    detail,
    action: 'retry',
    actionLabel: 'Try again',
  }
}
