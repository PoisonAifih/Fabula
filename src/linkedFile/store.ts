import type { LinkedFileConfig } from './types'

function key(projectId: string) {
  return `fabula.linkedFile.${projectId}`
}

export function getLinkedFileConfig(projectId: string): LinkedFileConfig | null {
  try {
    const raw = localStorage.getItem(key(projectId))
    if (!raw) return null
    const v = JSON.parse(raw) as LinkedFileConfig
    if (!v?.path || (v.kind !== 'docx' && v.kind !== 'txt')) return null
    if (v.scope !== 'manuscript' && v.scope !== 'per-chapter') return null
    return v
  } catch {
    return null
  }
}

export function setLinkedFileConfig(projectId: string, cfg: LinkedFileConfig | null) {
  try {
    if (!cfg) localStorage.removeItem(key(projectId))
    else localStorage.setItem(key(projectId), JSON.stringify(cfg))
  } catch { /* */ }
}

export function clearLinkedFileConfig(projectId: string) {
  setLinkedFileConfig(projectId, null)
}
