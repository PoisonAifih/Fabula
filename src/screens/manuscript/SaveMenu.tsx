import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { updateChapter } from '../../db/chapters'
import { updateProject } from '../../db/db'
import type { Chapter, Project } from '../../db/schema'
import { ensureDriveToken, getGoogleClientId, isTauriShell } from '../../gdocs/auth'
import { friendlyGoogleError } from '../../gdocs/friendlyError'
import {
  createFabulaProjectFolder, gdocsUserMessage, uploadTxtToDrive,
} from '../../gdocs/drive'
import { driveFolderWebLink, parseDriveFolderId } from '../../gdocs/folder'
import {
  chaptersToCombinedTxt, chapterToPlainTxt, chapterTxtFilename,
  sanitizeFilename,
} from '../../gdocs/txt'

export type SaveMenuHandle = { open: () => void }

export async function saveChapterToDriveFile(project: Project, chapter: Chapter) {
  if (!getGoogleClientId()) {
    throw new Error("Google sign-in isn't available on this copy of Fabula yet. You can still download a backup.")
  }
  if (isTauriShell()) throw new Error('Connect from the web version, or download .txt instead.')
  await ensureDriveToken({ interactive: true })
  if (!project.driveFolderId) throw new Error('Pick a Drive folder first.')
  const file = await uploadTxtToDrive({
    name: chapterTxtFilename(chapter),
    text: chapterToPlainTxt(chapter),
    folderId: project.driveFolderId,
    existingFileId: chapter.driveFileId,
  })
  if (file.id !== chapter.driveFileId) {
    await updateChapter(chapter.id, { driveFileId: file.id })
  }
  return file
}

const SaveMenu = forwardRef<SaveMenuHandle, {
  project: Project
  chapter: Chapter | null
  chapters: Chapter[]
}>(function SaveMenu({
  project,
  chapter,
  chapters,
}, ref) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; href?: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [folderDraft, setFolderDraft] = useState('')
  const [needFolder, setNeedFolder] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), [])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const ensureFolder = async (): Promise<string> => {
    if (project.driveFolderId) return project.driveFolderId
    setNeedFolder(true)
    throw new Error('Pick a Drive folder first.')
  }

  const saveFolderLink = async () => {
    const id = parseDriveFolderId(folderDraft)
    if (!id) {
      setErr('Paste a Drive folder link or id.')
      return
    }
    await updateProject(project.id, { driveFolderId: id })
    setNeedFolder(false)
    setErr(null)
    setToast({ text: 'Folder saved', href: driveFolderWebLink(id) })
  }

  const createFabulaFolder = async () => {
    setBusy(true)
    setErr(null)
    try {
      if (!getGoogleClientId()) throw new Error("Google sign-in isn't available on this copy of Fabula yet. You can still download a backup.")
      if (isTauriShell()) throw new Error('Connect from the web version, or download .txt instead.')
      await ensureDriveToken({ interactive: true })
      const folder = await createFabulaProjectFolder(project.title)
      await updateProject(project.id, { driveFolderId: folder.id })
      setNeedFolder(false)
      setToast({ text: 'Fabula folder ready — Open', href: folder.webViewLink })
    } catch (e) {
      setErr(friendlyGoogleError(e).headline)
    } finally {
      setBusy(false)
    }
  }

  const saveChapterToDrive = async () => {
    if (!chapter) return
    setBusy(true)
    setErr(null)
    setToast(null)
    try {
      if (!project.driveFolderId) {
        await ensureFolder()
        return
      }
      const file = await saveChapterToDriveFile(project, chapter)
      setToast({ text: 'Saved to Drive — Open', href: file.webViewLink })
      setOpen(false)
    } catch (e) {
      const msg = gdocsUserMessage(e)
      if (msg.includes('Pick a Drive folder') || msg.includes("isn't allowed")) {
        setErr(msg)
        setNeedFolder(true)
      } else {
        setErr(friendlyGoogleError(e).headline)
      }
    } finally {
      setBusy(false)
    }
  }

  const saveAllToDrive = async () => {
    setBusy(true)
    setErr(null)
    setToast(null)
    try {
      if (!getGoogleClientId()) throw new Error("Google sign-in isn't available on this copy of Fabula yet. You can still download a backup.")
      if (isTauriShell()) throw new Error('Connect from the web version, or download .txt instead.')
      await ensureDriveToken({ interactive: true })
      const folderId = await ensureFolder()
      let lastLink: string | undefined
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i]
        const file = await uploadTxtToDrive({
          name: chapterTxtFilename(ch, i),
          text: chapterToPlainTxt(ch),
          folderId,
          existingFileId: ch.driveFileId,
        })
        if (file.id !== ch.driveFileId) {
          await updateChapter(ch.id, { driveFileId: file.id })
        }
        lastLink = file.webViewLink
      }
      const combinedName = `${sanitizeFilename(project.title, 'manuscript')}.txt`
      const combined = await uploadTxtToDrive({
        name: combinedName,
        text: chaptersToCombinedTxt(project.title, chapters),
        folderId,
      })
      setToast({
        text: `Saved ${chapters.length} chapters + combined — Open`,
        href: combined.webViewLink ?? lastLink,
      })
      setOpen(false)
    } catch (e) {
      const msg = gdocsUserMessage(e)
      if (msg.includes('Pick a Drive folder') || msg.includes("isn't allowed")) {
        setErr(msg)
        setNeedFolder(true)
      } else {
        setErr(friendlyGoogleError(e).headline)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ed-save" ref={rootRef}>
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        Save ▾
      </button>
      {open && (
        <div className="ed-save-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="btn"
            disabled={busy || !chapter}
            onClick={() => void saveChapterToDrive()}
          >
            {busy ? 'Saving…' : 'Save to Google Drive'}
          </button>
          <p className="ed-hint" style={{ margin: '4px 6px' }}>Ctrl+Shift+S</p>
          <button
            type="button"
            role="menuitem"
            className="btn"
            disabled={busy || !chapters.length}
            onClick={() => void saveAllToDrive()}
          >
            Save all chapters to Drive
          </button>
          <p className="ed-hint" style={{ margin: '4px 6px' }}>
            Folder: {project.driveFolderId
              ? (
                <a href={driveFolderWebLink(project.driveFolderId)} target="_blank" rel="noopener noreferrer">
                  open
                </a>
              )
              : 'not set'}
            {' · '}
            <Link to="/settings">Settings → Drive</Link>
          </p>
        </div>
      )}

      {needFolder && (
        <div className="ed-save-folder">
          <p className="ed-hint" style={{ margin: 0 }}>
            Drive folder link (the connected Google account needs edit access), or create a Fabula folder.
          </p>
          <label className="field">
            <span>Drive folder link</span>
            <input
              value={folderDraft}
              placeholder="https://drive.google.com/drive/folders/…"
              onChange={(e) => setFolderDraft(e.target.value)}
            />
          </label>
          <div className="ed-save-folder-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => void saveFolderLink()}>
              Use this folder
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void createFabulaFolder()}>
              {busy ? 'Creating…' : 'Create Fabula folder'}
            </button>
            <button type="button" className="btn" onClick={() => setNeedFolder(false)}>Cancel</button>
          </div>
        </div>
      )}

      {err && <span className="ed-hint" style={{ color: 'var(--accent)' }}>{err}</span>}
      {toast && (
        <span className="ed-progress" role="status">
          {toast.href ? (
            <a href={toast.href} target="_blank" rel="noopener noreferrer">{toast.text}</a>
          ) : toast.text}
        </span>
      )}
    </div>
  )
})

export default SaveMenu
