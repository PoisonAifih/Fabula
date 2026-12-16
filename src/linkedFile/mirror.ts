import type { Chapter, Project } from '../db/schema'
import { buildLinkedPayload, chapterFileName, joinPath } from './buildPayload'
import { getLinkedFileConfig } from './store'
import { canUseTauriFs, createTauriFs } from './tauriFs'
import { ensureWritePermission, loadWebHandle, writeWebHandle } from './webFs'
import { isBusyError, writeAtomic } from './writeAtomic'
import type { LinkedFileConfig, LinkedStatus } from './types'

type Listener = (s: LinkedStatus) => void

const listeners = new Map<string, Set<Listener>>()
const statusByProject = new Map<string, LinkedStatus>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const writing = new Set<string>()

function emit(projectId: string, status: LinkedStatus) {
  statusByProject.set(projectId, status)
  listeners.get(projectId)?.forEach((fn) => fn(status))
}

export function getLinkedStatus(projectId: string): LinkedStatus {
  return statusByProject.get(projectId) ?? { state: 'idle' }
}

export function subscribeLinkedStatus(projectId: string, fn: Listener) {
  let set = listeners.get(projectId)
  if (!set) {
    set = new Set()
    listeners.set(projectId, set)
  }
  set.add(fn)
  fn(getLinkedStatus(projectId))
  return () => {
    set!.delete(fn)
    if (!set!.size) listeners.delete(projectId)
  }
}

export function scheduleLinkedWrite(
  projectId: string,
  getSnapshot: () => { project: Project; chapters: Chapter[]; author?: string },
  delayMs = 5000,
) {
  const prev = timers.get(projectId)
  if (prev) clearTimeout(prev)
  timers.set(projectId, setTimeout(() => {
    timers.delete(projectId)
    void writeLinkedNow(projectId, getSnapshot)
  }, delayMs))
}

export function cancelScheduledLinkedWrite(projectId: string) {
  const t = timers.get(projectId)
  if (t) clearTimeout(t)
  timers.delete(projectId)
}

export async function writeLinkedNow(
  projectId: string,
  getSnapshot: () => { project: Project; chapters: Chapter[]; author?: string },
): Promise<LinkedStatus> {
  const cfg = getLinkedFileConfig(projectId)
  if (!cfg) {
    const s: LinkedStatus = { state: 'idle' }
    emit(projectId, s)
    return s
  }
  if (writing.has(projectId)) {
    scheduleLinkedWrite(projectId, getSnapshot, 800)
    return getLinkedStatus(projectId)
  }
  writing.add(projectId)
  emit(projectId, { state: 'writing' })
  try {
    const { project, chapters, author } = getSnapshot()
    const status = await writeWithConfig(project, chapters, cfg, author)
    emit(projectId, status)
    return status
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Write failed.'
    const s: LinkedStatus = { state: 'error', at: Date.now(), message }
    emit(projectId, s)
    return s
  } finally {
    writing.delete(projectId)
  }
}

async function writeWithConfig(
  project: Project,
  chapters: Chapter[],
  cfg: LinkedFileConfig,
  author?: string,
): Promise<LinkedStatus> {
  if (canUseTauriFs()) {
    return writeTauri(project, chapters, cfg, author)
  }
  return writeWeb(project, chapters, cfg, author)
}

async function writeTauri(
  project: Project,
  chapters: Chapter[],
  cfg: LinkedFileConfig,
  author?: string,
): Promise<LinkedStatus> {
  const fs = await createTauriFs()
  const ordered = [...chapters].sort((a, b) => a.order - b.order)

  if (cfg.scope === 'per-chapter') {
    const folder = cfg.folder || cfg.path
    let lastPath = folder
    for (let i = 0; i < ordered.length; i++) {
      const ch = ordered[i]!
      const name = chapterFileName(ch, i, cfg.kind)
      const path = joinPath(folder, name)
      const payload = await buildLinkedPayload({
        project,
        chapters: [ch],
        cfg: { ...cfg, scope: 'manuscript', titlePage: false },
        author,
      })
      const result = await writeAtomic({
        fs,
        path,
        data: payload.data,
        onRetry: () => {
          emit(project.id, {
            state: 'retrying',
            at: Date.now(),
            message: 'Word has the file open; will retry. Close it or click Write to a copy',
          })
        },
      })
      lastPath = result.path
    }
    return { state: 'ok', at: Date.now(), path: lastPath }
  }

  const payload = await buildLinkedPayload({ project, chapters: ordered, cfg, author })
  const result = await writeAtomic({
    fs,
    path: cfg.path,
    data: payload.data,
    onRetry: () => {
      emit(project.id, {
        state: 'retrying',
        at: Date.now(),
        message: 'Word has the file open; will retry. Close it or click Write to a copy',
      })
    },
  })
  if (result.usedCopy) {
    return {
      state: 'ok',
      at: Date.now(),
      path: result.path,
    }
  }
  return { state: 'ok', at: Date.now(), path: result.path }
}

async function writeWeb(
  project: Project,
  chapters: Chapter[],
  cfg: LinkedFileConfig,
  author?: string,
): Promise<LinkedStatus> {
  const handle = await loadWebHandle(project.id)
  if (!handle) {
    throw new Error('Linked file handle missing. Link the file again.')
  }
  if (!(await ensureWritePermission(handle))) {
    throw new Error('Permission needed. Click Re-authorize.')
  }
  const ordered = [...chapters].sort((a, b) => a.order - b.order)
  const payload = await buildLinkedPayload({ project, chapters: ordered, cfg, author })
  try {
    await writeWebHandle(handle, payload.data)
  } catch (e) {
    if (isBusyError(e)) {
      emit(project.id, {
        state: 'retrying',
        at: Date.now(),
        message: 'Word has the file open; will retry. Close it or click Write to a copy',
      })
      await new Promise((r) => setTimeout(r, 800))
      await writeWebHandle(handle, payload.data)
    } else {
      throw e
    }
  }
  return { state: 'ok', at: Date.now(), path: handle.name || cfg.path }
}
