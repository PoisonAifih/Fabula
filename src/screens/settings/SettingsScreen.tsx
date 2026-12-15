import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import BackLink from '../../components/BackLink'
import {
  formatSyncPill, refreshOwner, signOutOwner, useDeviceFlow,
  useOwnerState, useSyncStatus,
} from '../../api/owner'
import { apiEnabled } from '../../api/config'
import { syncEngine } from '../../sync/engine'
import { db, updateProject } from '../../db/db'
import {
  BackupError, backupFilename, downloadBackup, exportAll, importBackup,
} from '../../lib/backup'
import {
  getLanguageToolConfig, isPublicLanguageToolUrl, PUBLIC_LT_BASE,
  setLanguageToolConfig, type LanguageToolConfig,
} from '../../editor/nlp/languagetool'
import {
  getGrammarSettings, patchGrammarSettings, RULE_DOCS,
  type EnglishVariant, type GrammarSettings, type RuleFamily,
} from '../../editor/nlp/settings'
import {
  connectGoogleDocs, disconnectGoogleDocs, DRIVE_FILE_SCOPE, DRIVE_FULL_SCOPE,
  getAllowFullDrive, getGoogleClientId, grantedGoogleScopes, isGoogleConnected,
  isTauriShell, setAllowFullDrive, setGoogleClientId, subscribeGoogleAuth,
} from '../../gdocs/auth'
import { useTheme } from '../../theme/useTheme'
import './settings.css'

export default function SettingsScreen() {
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const { theme, toggle } = useTheme()
  const device = useDeviceFlow()
  const [backupMsg, setBackupMsg] = useState<string | null>(null)
  const [firstSyncNote, setFirstSyncNote] = useState(() => {
    try {
      return localStorage.getItem('fabula.firstSyncNoteShown') !== '1'
    } catch {
      return true
    }
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const importMode = useRef<'merge' | 'copy'>('copy')

  const markNoteSeen = () => {
    try { localStorage.setItem('fabula.firstSyncNoteShown', '1') } catch { /* */ }
    setFirstSyncNote(false)
  }

  return (
    <main className="settings page">
      <header className="settings-head">
        <BackLink />
        <h1>Settings</h1>
      </header>

      {apiEnabled() && (
        <section className="settings-section">
          <h2 className="section-label"><em>01</em> Account & Sync</h2>
          {owner.status === 'loading' && <p className="hand">Checking sign-in…</p>}
          {owner.status === 'error' && (
            <p className="settings-err">
              {owner.message}{' '}
              <button type="button" className="btn" onClick={() => void refreshOwner()}>Retry</button>
            </p>
          )}
          {owner.status === 'signed_in' && (
            <div className="settings-stack">
              <p>Signed in as <strong>{owner.login}</strong></p>
              <p className="hand">{formatSyncPill(owner, sync) || 'Ready to sync'}</p>
              {firstSyncNote && (
                <p className="settings-note">
                  First sign-in on this device uploads your local stories; conflicts keep the newest edit.
                  <button type="button" className="btn" onClick={markNoteSeen}>Got it</button>
                </p>
              )}
              <div className="settings-row">
                <button type="button" className="btn" onClick={() => void syncEngine.syncNow()}>
                  Sync now
                </button>
                <button type="button" className="btn" onClick={signOutOwner}>Sign out</button>
              </div>
            </div>
          )}
          {(owner.status === 'signed_out' || owner.status === 'error') && (
            <div className="settings-stack">
              {device.state.phase === 'idle' || device.state.phase === 'done' ? (
                <button type="button" className="btn primary" onClick={() => void device.start()}>
                  Sign in as owner (GitHub)
                </button>
              ) : null}
              {device.state.phase === 'starting' && <p className="hand">Starting device sign-in…</p>}
              {device.state.phase === 'pending' && (() => {
                const started = device.state.started
                return (
                  <div className="device-flow">
                    <p className="device-code">{started.user_code}</p>
                    <div className="settings-row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(started.user_code)
                        }}
                      >
                        Copy
                      </button>
                      <a
                        className="btn"
                        href={started.verification_uri}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open GitHub
                      </a>
                      <button type="button" className="btn" onClick={device.cancel}>Cancel</button>
                    </div>
                    <p className="hand">Enter this code on GitHub, then wait here.</p>
                  </div>
                )
              })()}
              {device.state.phase === 'denied' && (
                <p className="settings-err">
                  This Fabula server is private to its owner.
                  <button type="button" className="btn" onClick={device.cancel}>OK</button>
                </p>
              )}
              {device.state.phase === 'error' && (
                <p className="settings-err">
                  {device.state.message}
                  <button type="button" className="btn" onClick={device.cancel}>OK</button>
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <GoogleDocsSettings />
      <GoogleDriveSettings />
      <GrammarSettingsPanel />

      <section className="settings-section">
        <h2 className="section-label"><em>05</em> Backup</h2>
        <div className="settings-row">
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                const data = await exportAll()
                downloadBackup(data, backupFilename('fabula-library', data.exportedAt))
                setBackupMsg(null)
              } catch (e) {
                setBackupMsg(e instanceof BackupError ? e.message : 'Export failed.')
              }
            }}
          >
            Export all
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => { importMode.current = 'merge'; fileRef.current?.click() }}
          >
            Import file… (Merge)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => { importMode.current = 'copy'; fileRef.current?.click() }}
          >
            Import as copy…
          </button>
        </div>
        {backupMsg && <p className="settings-note">{backupMsg}</p>}
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              if (file.size > 50 * 1024 * 1024) throw new BackupError('File is larger than 50MB.')
              const result = await importBackup(await file.text(), importMode.current)
              setBackupMsg(`Imported ${result.projects} stories, ${result.rows} rows (${importMode.current}).`)
            } catch (err) {
              setBackupMsg(err instanceof BackupError ? err.message : 'Import failed.')
            }
          }}
        />
      </section>

      <section className="settings-section">
        <h2 className="section-label"><em>06</em> Appearance</h2>
        <button type="button" className="btn" onClick={toggle}>
          {theme === 'dark' ? 'Switch to parchment theme' : 'Switch to leather theme'}
        </button>
      </section>
    </main>
  )
}

function GrammarSettingsPanel() {
  const projects = useLiveQuery(
    () => db.projects.filter((p) => !p.deletedAt).toArray(),
    [],
    [],
  )
  const [gs, setGs] = useState<GrammarSettings>(() => getGrammarSettings())
  const [projectId, setProjectId] = useState('')
  const project = projects.find((p) => p.id === projectId) ?? null
  const words = project?.dictionary ?? []

  const save = (next: GrammarSettings) => {
    setGs(next)
    patchGrammarSettings(next)
  }

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>04</em> Grammar</h2>
      <p className="settings-note">
        Local offline engine (spelling + rule-based grammar). Runs in a background worker.
      </p>
      <label className="field">
        <span>English variant</span>
        <select
          value={gs.variant}
          onChange={(e) => save({ ...gs, variant: e.target.value as EnglishVariant })}
        >
          <option value="en-US">English (US)</option>
          <option value="en-GB">English (UK)</option>
        </select>
      </label>
      <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={gs.checkDialogue}
          onChange={(e) => save({ ...gs, checkDialogue: e.target.checked })}
        />
        <span>Check dialogue too (grammar/style inside quotes; spelling always runs)</span>
      </label>
      <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={gs.browserSpellcheck}
          onChange={(e) => save({ ...gs, browserSpellcheck: e.target.checked })}
        />
        <span>Use browser spellcheck too (red underlines; often flags invented names)</span>
      </label>

      <h3 className="hand" style={{ marginTop: 16 }}>Rules</h3>
      <div className="settings-stack">
        {RULE_DOCS.map((r) => (
          <label key={r.id} className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={gs.rules[r.id]}
              onChange={(e) => {
                const rules = { ...gs.rules, [r.id]: e.target.checked } as Record<RuleFamily, boolean>
                save({ ...gs, rules })
              }}
            />
            <span>
              <strong>{r.label}</strong>
              {' — '}
              {r.why}
            </span>
          </label>
        ))}
      </div>

      <h3 className="hand" style={{ marginTop: 16 }}>Story dictionary</h3>
      <label className="field">
        <span>Story</span>
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">— pick —</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.title || 'Untitled'}</option>
          ))}
        </select>
      </label>
      {project && (
        <ul className="settings-stack" style={{ listStyle: 'none', padding: 0 }}>
          {words.length === 0 && <li className="hand">No custom words yet. Add them from spelling cards in the Editor.</li>}
          {words.map((w) => (
            <li key={w} className="settings-row" style={{ justifyContent: 'space-between' }}>
              <span>{w}</span>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void updateProject(project.id, {
                    dictionary: words.filter((x) => x !== w),
                  })
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <LanguageToolAdvanced />
    </section>
  )
}

function LanguageToolAdvanced() {
  const [open, setOpen] = useState(false)
  const [cfg, setCfg] = useState<LanguageToolConfig>(() => getLanguageToolConfig())
  const [urlDraft, setUrlDraft] = useState(() => getLanguageToolConfig().url)
  const [publicWarn, setPublicWarn] = useState(false)
  const [publicOk, setPublicOk] = useState(false)

  const saveCfg = (next: LanguageToolConfig) => {
    setLanguageToolConfig(next)
    setCfg(next)
    setUrlDraft(next.url)
  }

  const applyUrl = (raw: string) => {
    const url = raw.trim()
    if (!url) {
      saveCfg({ url: '', publicConfirmed: false })
      setPublicWarn(false)
      setPublicOk(false)
      return
    }
    if (isPublicLanguageToolUrl(url) && !cfg.publicConfirmed && !publicOk) {
      setPublicWarn(true)
      setUrlDraft(url)
      return
    }
    saveCfg({
      url,
      publicConfirmed: isPublicLanguageToolUrl(url)
        ? (cfg.publicConfirmed || publicOk)
        : false,
    })
    setPublicWarn(false)
  }

  return (
    <div style={{ marginTop: 20 }}>
      <button type="button" className="btn" onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide advanced' : 'Advanced'}
      </button>
      {open && (
        <div className="settings-stack" style={{ marginTop: 12 }}>
          <p className="settings-note">
            Optional LanguageTool server. Empty by default — local checks only, no network.
            Fabula does not host a LanguageTool server. Self-host locally, for example:
            {' '}
            <code>docker run -d -p 127.0.0.1:8010:8010 erikvl87/languagetool</code>
            {' '}
            (enable CORS with <code>--allow-origin &apos;*&apos;</code> if the browser blocks requests),
            then set the URL to <code>http://127.0.0.1:8010</code>. Or use the public service with
            an explicit confirmation below.
          </p>
          <label className="field">
            <span>LanguageTool server URL</span>
            <input
              value={urlDraft}
              placeholder="http://127.0.0.1:8010"
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={() => applyUrl(urlDraft)}
            />
          </label>
          <div className="settings-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setPublicWarn(true)
                setPublicOk(false)
                setUrlDraft(PUBLIC_LT_BASE)
              }}
            >
              Use the public LanguageTool service
            </button>
            {cfg.url && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  saveCfg({ url: '', publicConfirmed: false })
                  setPublicWarn(false)
                  setPublicOk(false)
                }}
              >
                Clear
              </button>
            )}
          </div>
          {publicWarn && (
            <div className="settings-stack" style={{
              padding: 12,
              border: '1px solid color-mix(in srgb, var(--accent) 45%, transparent)',
              background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
            }}
            >
              <p className="settings-note" style={{ margin: 0 }}>
                Your text is sent to languagetool.org. Free tier has rate limits.
                Don&apos;t use this for unpublished work you want to keep private.
              </p>
              <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  checked={publicOk}
                  onChange={(e) => setPublicOk(e.target.checked)}
                />
                <span>I understand and want to use the public service on this device</span>
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={!publicOk}
                onClick={() => {
                  saveCfg({ url: PUBLIC_LT_BASE, publicConfirmed: true })
                  setPublicWarn(false)
                }}
              >
                Enable public LanguageTool
              </button>
            </div>
          )}
          {cfg.url && (
            <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
              Active: {cfg.url}
              {isPublicLanguageToolUrl(cfg.url) ? ' (public, confirmed on this device)' : ''}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function GoogleDocsSettings() {
  const [clientId, setClientIdState] = useState(() => getGoogleClientId())
  const [connected, setConnected] = useState(() => isGoogleConnected())
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const envId = typeof import.meta.env.VITE_GOOGLE_CLIENT_ID === 'string'
    && !!import.meta.env.VITE_GOOGLE_CLIENT_ID.trim()

  useEffect(() => subscribeGoogleAuth(() => setConnected(isGoogleConnected())), [])

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>02</em> Google Docs</h2>
      {!clientId && (
        <div className="settings-stack">
          <p className="settings-note">
            Create an OAuth client of type Web in Google Cloud, enable the Google Docs API,
            and add your Pages origin plus http://localhost:5173 as authorised JavaScript origins.
            Then paste the client ID below (or set VITE_GOOGLE_CLIENT_ID).
          </p>
        </div>
      )}
      <label className="field">
        <span>Google OAuth client ID{envId ? ' (env overrides localStorage)' : ''}</span>
        <input
          value={clientId}
          placeholder="….apps.googleusercontent.com"
          onChange={(e) => setClientIdState(e.target.value)}
          onBlur={() => setGoogleClientId(clientId)}
          disabled={envId}
        />
      </label>
      <div className="settings-row">
        {connected ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              disconnectGoogleDocs()
              setConnected(false)
              setMsg('Disconnected.')
            }}
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={busy || !clientId || isTauriShell()}
            onClick={() => {
              setGoogleClientId(clientId)
              setBusy(true)
              setMsg(null)
              void connectGoogleDocs({ interactive: true })
                .then(() => {
                  setConnected(true)
                  setMsg('Connected (read-only).')
                })
                .catch((e) => {
                  setMsg(e instanceof Error ? e.message : 'Connect failed.')
                })
                .finally(() => setBusy(false))
            }}
          >
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        )}
        <span className="hand settings-note">
          {connected ? 'Connected · documents.readonly' : 'Not connected'}
        </span>
      </div>
      {isTauriShell() && (
        <p className="settings-note">
          Connect from the web version, or paste the text. The desktop shell cannot open the Google sign-in popup.
        </p>
      )}
      {msg && <p className="settings-note">{msg}</p>}
    </section>
  )
}

function GoogleDriveSettings() {
  const [fullDrive, setFullDrive] = useState(() => getAllowFullDrive())
  const [scopes, setScopes] = useState(() => grantedGoogleScopes())
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => subscribeGoogleAuth(() => setScopes(grantedGoogleScopes())), [])

  const hasFile = scopes.includes(DRIVE_FILE_SCOPE) || scopes.includes(DRIVE_FULL_SCOPE)
  const hasFull = scopes.includes(DRIVE_FULL_SCOPE)

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>03</em> Google Drive</h2>
      <p className="settings-note">
        Save chapter .txt files from the Editor. The Drive folder link is set per story
        (Editor → Save → Save to Google Drive). The Google account you connect needs edit access to that folder.
      </p>
      <p className="settings-note">
        Enable the <strong>Google Drive API</strong> in Google Cloud and add the Drive scopes on the OAuth consent screen.
        Recommended: create a Fabula folder from the Editor (works with drive.file). Pasted folder links often need full Drive access.
      </p>
      <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={fullDrive}
          onChange={(e) => {
            const on = e.target.checked
            setFullDrive(on)
            setAllowFullDrive(on)
            setMsg(on
              ? 'Next Save to Drive will request full Drive access (restricted scope; fine in test mode).'
              : 'Using drive.file only (app-created folders).')
          }}
        />
        <span>
          Allow access to any folder I paste (full Drive access). Restricted scope — fine for your own test account;
          Google verification required for public apps.
        </span>
      </label>
      <p className="hand settings-note">
        {hasFull
          ? 'Drive scope: full drive'
          : hasFile
            ? 'Drive scope: drive.file'
            : 'Drive not connected yet (requested on first Save to Drive).'}
      </p>
      {msg && <p className="settings-note">{msg}</p>}
    </section>
  )
}
