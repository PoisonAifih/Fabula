import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
import { inPhoneApp } from '../../lib/phoneApp'
import { ChevronDown } from 'lucide-react'

export type SaveMenuHandle = { open: () => void }

export async function saveChapterToDriveFile(project: Project, chapter: Chapter) {
  if (!getGoogleClientId()) {
    throw new Error("Google log in isn't available on this copy of Fabula yet. You can still download a backup.")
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
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const folderRef = useRef<HTMLDivElement>(null)

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), [])

  useLayoutEffect(() => {
    if (!open && !needFolder) return
    const place = () => {
      const button = buttonRef.current
      if (!button) return
      const anchor = button.getBoundingClientRect()
      const margin = 8
      const gap = 4
      const els = [menuRef.current, folderRef.current].filter((el): el is HTMLDivElement => !!el)
      for (const el of els) el.style.maxHeight = ''
      const sizes = els.map((el) => ({ el, w: el.offsetWidth, h: el.offsetHeight }))
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)))
      const leftFor = (w: number, preferred: number) => {
        let left = preferred
        if (left + w > vw - margin) left = anchor.right - w
        return clamp(left, margin, vw - margin - w)
      }
      const stackedH = sizes.reduce((n, s) => n + s.h, 0) + gap * (sizes.length - 1)
      const rowW = sizes.reduce((n, s) => n + s.w, 0) + gap * (sizes.length - 1)
      const sideBySide = sizes.length > 1 && stackedH > vh - margin * 2 && rowW <= vw - margin * 2

      if (sideBySide) {
        const rowH = Math.max(...sizes.map((s) => s.h))
        let top = anchor.bottom + gap
        if (top + rowH > vh - margin && anchor.top - gap - rowH >= margin) top = anchor.top - gap - rowH
        top = clamp(top, margin, vh - margin - rowH)
        let left = leftFor(rowW, anchor.left)
        for (const s of sizes) {
          const h = Math.min(s.h, vh - margin * 2)
          if (h < s.h) s.el.style.maxHeight = `${h}px`
          s.el.style.left = `${left}px`
          s.el.style.top = `${top}px`
          left += s.w + gap
        }
        return
      }

      const availH = vh - margin * 2
      const scale = stackedH > availH ? (availH - gap * (sizes.length - 1)) / sizes.reduce((n, s) => n + s.h, 0) : 1
      const heights = sizes.map((s) => Math.max(0, Math.floor(s.h * scale)))
      const groupH = heights.reduce((n, h) => n + h, 0) + gap * (sizes.length - 1)
      let top = anchor.bottom + gap
      if (top + groupH > vh - margin && anchor.top - gap - groupH >= margin) top = anchor.top - gap - groupH
      top = clamp(top, margin, vh - margin - groupH)
      sizes.forEach((s, i) => {
        if (heights[i] < s.h) s.el.style.maxHeight = `${heights[i]}px`
        s.el.style.left = `${leftFor(s.w, anchor.left)}px`
        s.el.style.top = `${top}px`
        top += heights[i] + gap
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, needFolder, err, busy])

  useEffect(() => {
    if (!open && !needFolder) return
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target)) return
      if (menuRef.current?.contains(target) || folderRef.current?.contains(target)) return
      setOpen(false)
      setNeedFolder(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      setNeedFolder(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, needFolder])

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
      if (!getGoogleClientId()) throw new Error("Google log in isn't available on this copy of Fabula yet. You can still download a backup.")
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
      if (!getGoogleClientId()) throw new Error("Google log in isn't available on this copy of Fabula yet. You can still download a backup.")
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
      const combinedName = `${sanitizeFilename(project.title, 'story')}.txt`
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

  // Drive needs a Google log in, which does not work inside the phone app.
  if (inPhoneApp) return null

  return (
    <div className="ed-save" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        Save <ChevronDown size={16} />
      </button>
      {open && createPortal(
        <div ref={menuRef} className="ed-save-menu ed-save-float" role="menu">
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
        </div>,
        document.body,
      )}

      {needFolder && createPortal(
        <div ref={folderRef} className="ed-save-folder ed-save-float">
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
        </div>,
        document.body,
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
