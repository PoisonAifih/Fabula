import { isTauriShell } from '../gdocs/auth'
import type { FsAdapter } from './types'

export function canUseTauriFs() {
  return isTauriShell()
}

export async function createTauriFs(): Promise<FsAdapter> {
  const fs = await import('@tauri-apps/plugin-fs')
  return {
    async writeBytes(path, data) {
      await fs.writeFile(path, data)
    },
    async writeText(path, text) {
      await fs.writeTextFile(path, text)
    },
    async rename(from, to) {
      await fs.rename(from, to)
    },
    async exists(path) {
      return fs.exists(path)
    },
    async remove(path) {
      await fs.remove(path)
    },
  }
}

export async function pickSavePath(opts: {
  defaultPath?: string
  filters: { name: string; extensions: string[] }[]
}): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const path = await save({
    defaultPath: opts.defaultPath,
    filters: opts.filters,
  })
  return typeof path === 'string' ? path : null
}

export async function pickFolder(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const path = await open({ directory: true, multiple: false })
  return typeof path === 'string' ? path : null
}

export async function pickOpenFile(opts: {
  filters: { name: string; extensions: string[] }[]
}): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const path = await open({ multiple: false, filters: opts.filters })
  return typeof path === 'string' ? path : null
}

export async function readTauriBytes(path: string): Promise<Uint8Array> {
  const fs = await import('@tauri-apps/plugin-fs')
  return fs.readFile(path)
}

export async function readTauriText(path: string): Promise<string> {
  const fs = await import('@tauri-apps/plugin-fs')
  return fs.readTextFile(path)
}
