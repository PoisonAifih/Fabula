import { useEffect, useState } from 'react'
import type { Project } from '../../db/schema'
import {
  connectGoogleDocs, getGoogleClientId, googleNeedsReconnect, isGoogleConnected,
  isGoogleSessionKnown, isTauriShell, subscribeGoogleAuth,
} from '../../gdocs/auth'
import { fetchGoogleDocument, GDocsApiError, gdocsUserMessage } from '../../gdocs/api'
import { friendlyGoogleError } from '../../gdocs/friendlyError'
import { applyTabImport, type TabChoice } from '../../gdocs/import'
import { applyRememberedRoles, type GDocTabRole } from '../../gdocs/tabs'
import { parseGoogleDocUrl } from '../../gdocs/url'

type Row = {
  tabId: string
  title: string
  nestingLevel: number
  isNew?: boolean
  role: GDocTabRole
  text: string
}

export default function LinkGoogleDocDialog({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const [url, setUrl] = useState(
    project.googleDoc?.id
      ? `https://docs.google.com/document/d/${project.googleDoc.id}/edit`
      : '',
  )
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [errNeedsConnect, setErrNeedsConnect] = useState(false)
  const [connected, setConnected] = useState(isGoogleConnected())
  const [sessionKnown, setSessionKnown] = useState(isGoogleSessionKnown())
  const [needsReconnect, setNeedsReconnect] = useState(googleNeedsReconnect())
  const clientId = getGoogleClientId()

  useEffect(() => subscribeGoogleAuth(() => {
    setConnected(isGoogleConnected())
    setSessionKnown(isGoogleSessionKnown())
    setNeedsReconnect(googleNeedsReconnect())
  }), [])

  const loadTabs = async () => {
    setErr(null)
    setErrNeedsConnect(false)
    const parsed = parseGoogleDocUrl(url)
    if (!parsed) {
      setErr('Paste a Google Docs URL (docs.google.com/document/d/…).')
      return
    }
    setBusy(true)
    try {
      const fetched = await fetchGoogleDocument(parsed.docId, project.googleDoc?.tabs)
      const roles = applyRememberedRoles(fetched.tabs, project.googleDoc?.tabs)
      setRows(roles.map((r) => {
        const tab = fetched.tabs.find((t) => t.tabId === r.tabId)
        return {
          ...r,
          text: tab?.text ?? '',
        }
      }))
    } catch (e) {
      if (e instanceof GDocsApiError) {
        setErr(e.message)
        setErrNeedsConnect(e.code === 'not-public' || e.code === 'no-api-key')
        if (e.status === 401) setConnected(false)
      } else {
        setErr(friendlyGoogleError(e).headline)
      }
    } finally {
      setBusy(false)
    }
  }

  const connectAndLoad = () => {
    setBusy(true)
    setErr(null)
    void connectGoogleDocs({ interactive: true }).then(
      () => {
        setConnected(true)
        setErrNeedsConnect(false)
        setBusy(false)
        void loadTabs()
      },
      (e) => {
        setErr(friendlyGoogleError(e).headline)
        setBusy(false)
      },
    )
  }

  const apply = async () => {
    if (!rows) return
    const parsed = parseGoogleDocUrl(url)
    if (!parsed) return
    setBusy(true)
    setErr(null)
    try {
      const choices: TabChoice[] = rows.map((r) => ({
        tabId: r.tabId,
        title: r.title,
        role: r.role,
        text: r.text,
      }))
      await applyTabImport({ project, docId: parsed.docId, choices })
      onClose()
    } catch (e) {
      setErr(gdocsUserMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const setRole = (tabId: string, role: GDocTabRole) => {
    setRows((prev) => prev?.map((r) => (r.tabId === tabId ? { ...r, role } : r)) ?? null)
  }

  return (
    <div className="ms-link-overlay" role="dialog" aria-modal="true" aria-label="Link Google Doc">
      <div className="ms-link-panel">
        <header className="ms-link-head">
          <h2>Link Google Doc</h2>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </header>

        <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
          One manuscript doc with tabs → chapters and notes. Public docs (&ldquo;Anyone with the
          link&rdquo;) open without signing in; private docs need Google sign-in.
        </p>

        <label className="field">
          <span>Document URL</span>
          <input
            value={url}
            placeholder="https://docs.google.com/document/d/…/edit"
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>

        <div className="settings-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void loadTabs()}
          >
            {busy ? 'Loading…' : project.googleDoc ? 'Re-sync tabs' : 'Fetch tabs'}
          </button>
          {!connected && clientId && !isTauriShell() && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                void connectGoogleDocs({ interactive: true }).then(
                  () => setConnected(true),
                  (e) => setErr(friendlyGoogleError(e).headline),
                )
              }}
            >
              {needsReconnect || sessionKnown ? 'Log in again to Google' : 'Connect Google'}
            </button>
          )}
          {needsReconnect && (
            <span className="hand" style={{ fontSize: '0.8rem' }}>Connected (log in again needed)</span>
          )}
        </div>

        {err && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p className="settings-err" style={{ color: 'crimson', margin: 0 }}>{err}</p>
            {errNeedsConnect && !connected && clientId && !isTauriShell() && (
              <div>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={connectAndLoad}
                >
                  {needsReconnect || sessionKnown ? 'Log in again to Google' : 'Connect Google'}
                </button>
              </div>
            )}
          </div>
        )}

        {rows && (
          <div className="ms-link-tabs">
            <p className="hand" style={{ margin: 0, fontSize: '0.8rem' }}>
              Chapter = manuscript chapter · Notes = project note · Ignore = skip
            </p>
            <ul>
              {rows.map((r) => (
                <li key={r.tabId} style={{ paddingLeft: r.nestingLevel * 16 }}>
                  <span>
                    {r.title}
                    {r.isNew ? <em> · new</em> : null}
                  </span>
                  <select
                    value={r.role}
                    onChange={(e) => setRole(r.tabId, e.target.value as GDocTabRole)}
                  >
                    <option value="chapter">Chapter</option>
                    <option value="notes">Notes</option>
                    <option value="ignore">Ignore</option>
                  </select>
                </li>
              ))}
            </ul>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void apply()}>
              {busy ? 'Applying…' : 'Apply'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
