import { useEffect, useMemo, useState } from 'react'
import { createChapter, updateChapter } from '../db/chapters'
import { inPhoneApp, PHONE_LATER } from '../lib/phoneApp'
import type { Chapter, Project } from '../db/schema'
import { sanitizeFilename } from '../gdocs/txt'
import {
  previewImportFromDocx, previewImportFromTxt, tipTapFromPlain,
} from './importDoc'
import {
  cancelScheduledLinkedWrite, getLinkedStatus, scheduleLinkedWrite,
  subscribeLinkedStatus, writeLinkedNow,
} from './mirror'
import { clearLinkedFileConfig, getLinkedFileConfig, setLinkedFileConfig } from './store'
import {
  canUseTauriFs, pickFolder, pickOpenFile, pickSavePath, readTauriBytes, readTauriText,
} from './tauriFs'
import type { ImportChapterPreview, LinkedFileConfig, LinkedKind, LinkedScope, LinkedStatus } from './types'
import {
  clearWebHandle, ensureWritePermission, loadWebHandle, pickSaveHandle,
  saveWebHandle, supportsFileSystemAccess,
} from './webFs'

function formatUpdated(at: number) {
  const d = new Date(at)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function statusText(s: LinkedStatus): string | null {
  if (s.state === 'writing') return 'Writing…'
  if (s.state === 'ok') return `File updated ${formatUpdated(s.at)}`
  if (s.state === 'retrying') return s.message
  if (s.state === 'error') return s.message
  return null
}

export default function LinkedFilePanel({
  project,
  chapters,
}: {
  project: Project
  chapters: Chapter[]
}) {
  const tauri = canUseTauriFs()
  const webFs = !tauri && supportsFileSystemAccess()
  const linkSupported = !inPhoneApp && (tauri || webFs)
  const [cfg, setCfg] = useState<LinkedFileConfig | null>(() => getLinkedFileConfig(project.id))
  const [status, setStatus] = useState<LinkedStatus>(() => getLinkedStatus(project.id))
  const [kind, setKind] = useState<LinkedKind>(cfg?.kind ?? 'docx')
  const [scope, setScope] = useState<LinkedScope>(cfg?.scope ?? 'manuscript')
  const [busy, setBusy] = useState(false)
  const [importPreview, setImportPreview] = useState<ImportChapterPreview[] | null>(null)
  const [importErr, setImportErr] = useState<string | null>(null)

  useEffect(() => {
    setCfg(getLinkedFileConfig(project.id))
    return subscribeLinkedStatus(project.id, setStatus)
  }, [project.id])

  const snapshot = useMemo(() => () => ({ project, chapters }), [project, chapters])

  useEffect(() => {
    if (!getLinkedFileConfig(project.id)) return
    scheduleLinkedWrite(project.id, snapshot)
    return () => cancelScheduledLinkedWrite(project.id)
  }, [project.id, chapters, snapshot])

  useEffect(() => {
    const onLeave = () => {
      if (!getLinkedFileConfig(project.id)) return
      void writeLinkedNow(project.id, snapshot)
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [project.id, snapshot])

  const linkFile = async () => {
    setBusy(true)
    setImportErr(null)
    try {
      if (tauri) {
        if (scope === 'per-chapter') {
          const folder = await pickFolder()
          if (!folder) return
          const next: LinkedFileConfig = {
            path: folder,
            folder,
            kind,
            scope: 'per-chapter',
            titlePage: true,
          }
          setLinkedFileConfig(project.id, next)
          setCfg(next)
          await writeLinkedNow(project.id, snapshot)
          return
        }
        const defaultName = `${sanitizeFilename(project.title, 'story')}.${kind}`
        const path = await pickSavePath({
          defaultPath: defaultName,
          filters: kind === 'docx'
            ? [{ name: 'Word', extensions: ['docx'] }]
            : [{ name: 'Text', extensions: ['txt'] }],
        })
        if (!path) return
        const next: LinkedFileConfig = { path, kind, scope: 'manuscript', titlePage: true }
        setLinkedFileConfig(project.id, next)
        setCfg(next)
        await writeLinkedNow(project.id, snapshot)
        return
      }
      if (webFs) {
        const handle = await pickSaveHandle({
          suggestedName: `${sanitizeFilename(project.title, 'story')}.${kind}`,
          extensions: [`.${kind}`],
        })
        if (!handle) return
        await saveWebHandle(project.id, handle)
        const next: LinkedFileConfig = {
          path: handle.name,
          kind,
          scope: 'manuscript',
          titlePage: true,
        }
        setLinkedFileConfig(project.id, next)
        setCfg(next)
        await writeLinkedNow(project.id, snapshot)
      }
    } catch (e) {
      setImportErr(e instanceof Error ? e.message : 'Could not link file.')
    } finally {
      setBusy(false)
    }
  }

  const unlink = async () => {
    clearLinkedFileConfig(project.id)
    await clearWebHandle(project.id)
    setCfg(null)
    setStatus({ state: 'idle' })
  }

  const reauth = async () => {
    const handle = await loadWebHandle(project.id)
    if (!handle) {
      setImportErr('No linked handle. Link a file again.')
      return
    }
    const ok = await ensureWritePermission(handle)
    setImportErr(ok ? null : 'Permission denied.')
    if (ok) await writeLinkedNow(project.id, snapshot)
  }

  const runImportPick = async () => {
    setBusy(true)
    setImportErr(null)
    setImportPreview(null)
    try {
      if (tauri) {
        const path = await pickOpenFile({
          filters: [
            { name: 'Word or text', extensions: ['docx', 'txt'] },
          ],
        })
        if (!path) return
        if (path.toLowerCase().endsWith('.docx')) {
          const bytes = await readTauriBytes(path)
          setImportPreview(await previewImportFromDocx(bytes))
        } else {
          const text = await readTauriText(path)
          setImportPreview(await previewImportFromTxt(text))
        }
        return
      }
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.docx,.txt,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      const file = await new Promise<File | null>((resolve) => {
        input.onchange = () => resolve(input.files?.[0] ?? null)
        input.click()
      })
      if (!file) return
      if (file.name.toLowerCase().endsWith('.docx')) {
        const buf = await file.arrayBuffer()
        setImportPreview(await previewImportFromDocx(buf))
      } else {
        setImportPreview(await previewImportFromTxt(await file.text()))
      }
    } catch (e) {
      setImportErr(e instanceof Error ? e.message : 'Import failed.')
    } finally {
      setBusy(false)
    }
  }

  const applyImport = async (mode: 'new' | 'update') => {
    if (!importPreview?.length) return
    setBusy(true)
    try {
      if (mode === 'new') {
        for (const ch of importPreview) {
          const row = await createChapter(project.id, ch.title)
          await updateChapter(row.id, { content: tipTapFromPlain(ch.plain) })
        }
      } else {
        const ordered = [...chapters].sort((a, b) => a.order - b.order)
        for (let i = 0; i < importPreview.length; i++) {
          const preview = importPreview[i]!
          const existing = ordered[i]
          if (existing) {
            await updateChapter(existing.id, {
              title: preview.title,
              content: tipTapFromPlain(preview.plain),
            })
          } else {
            const row = await createChapter(project.id, preview.title)
            await updateChapter(row.id, { content: tipTapFromPlain(preview.plain) })
          }
        }
      }
      setImportPreview(null)
    } catch (e) {
      setImportErr(e instanceof Error ? e.message : 'Could not apply import.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ms-linked">
      {!inPhoneApp && <p className="ed-hint" style={{ margin: '6px 0 4px' }}>
        Linked output is one-way (Fabula → file). Changes made in Word won&apos;t come back. Use Import to bring a copy in.
      </p>}

      {inPhoneApp && (
        <p className="ed-hint" style={{ margin: '6px 0' }}>Linked files: {PHONE_LATER.toLowerCase()}</p>
      )}

      {!linkSupported && !inPhoneApp && (
        <p className="ed-hint" style={{ margin: '0 0 8px' }}>
          Link a Word file needs the desktop app or Chromium. Here you can still Export or Import.
        </p>
      )}

      {linkSupported && (
        <>
          <div className="ed-export-fieldset" style={{ padding: 0 }}>
            <label>
              <input
                type="radio"
                name={`link-kind-${project.id}`}
                checked={kind === 'docx'}
                disabled={!!cfg}
                onChange={() => setKind('docx')}
              />
              .docx
            </label>
            <label>
              <input
                type="radio"
                name={`link-kind-${project.id}`}
                checked={kind === 'txt'}
                disabled={!!cfg}
                onChange={() => setKind('txt')}
              />
              .txt
            </label>
          </div>
          {tauri && (
            <div className="ed-export-fieldset" style={{ padding: 0 }}>
              <label>
                <input
                  type="radio"
                  name={`link-scope-${project.id}`}
                  checked={scope === 'manuscript'}
                  disabled={!!cfg}
                  onChange={() => setScope('manuscript')}
                />
                Whole story
              </label>
              <label>
                <input
                  type="radio"
                  name={`link-scope-${project.id}`}
                  checked={scope === 'per-chapter'}
                  disabled={!!cfg}
                  onChange={() => setScope('per-chapter')}
                />
                One file per chapter
              </label>
            </div>
          )}
          {!cfg ? (
            <button type="button" className="btn" disabled={busy} onClick={() => void linkFile()}>
              Link a Word file…
            </button>
          ) : (
            <div style={{ display: 'grid', gap: 4 }}>
              <p className="ed-hint" style={{ margin: 0 }}>
                Linked: {cfg.path}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void writeLinkedNow(project.id, snapshot)}
                >
                  Write now
                </button>
                {webFs && (
                  <button type="button" className="btn" disabled={busy} onClick={() => void reauth()}>
                    Re-authorize
                  </button>
                )}
                <button type="button" className="btn" disabled={busy} onClick={() => void unlink()}>
                  Unlink
                </button>
              </div>
              {statusText(status) && (
                <p className="ed-hint" style={{ margin: 0 }} role="status">{statusText(status)}</p>
              )}
            </div>
          )}
        </>
      )}

      <button
        type="button"
        className="btn"
        style={{ marginTop: 6 }}
        disabled={busy}
        onClick={() => void runImportPick()}
      >
        Import from .docx/.txt
      </button>

      {importErr && (
        <p className="ed-hint" style={{ color: 'var(--accent)', margin: '4px 0 0' }}>{importErr}</p>
      )}

      {importPreview && (
        <div className="ms-import-preview">
          <p className="ed-hint" style={{ margin: '8px 0 4px' }}>
            Detected {importPreview.length} chapter{importPreview.length === 1 ? '' : 's'}. Nothing is applied until you choose:
          </p>
          <ul className="ms-import-list">
            {importPreview.map((c, i) => (
              <li key={`${c.title}-${i}`}>
                <strong>{c.title}</strong>
                <span className="ed-hint"> — {c.plain.slice(0, 80)}{c.plain.length > 80 ? '…' : ''}</span>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void applyImport('new')}>
              Add as new chapters
            </button>
            <button type="button" className="btn" disabled={busy || !chapters.length} onClick={() => void applyImport('update')}>
              Update existing in order
            </button>
            <button type="button" className="btn" onClick={() => setImportPreview(null)}>Cancel</button>
          </div>
        </div>
      )}

    </div>
  )
}
