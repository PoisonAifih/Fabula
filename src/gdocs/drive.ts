import { ensureDriveToken, getGoogleAccessToken } from './auth'
import { GDocsApiError, gdocsUserMessage } from './api'
import { buildDriveMultipart } from './txt'
import { driveFolderWebLink } from './folder'

export { gdocsUserMessage }

export type DriveFileResult = {
  id: string
  name: string
  webViewLink?: string
}

const FOLDER_HINT =
  "Fabula isn't allowed in that folder with the current permission. Use 'Create Fabula folder' (recommended) or grant full Drive access."

async function driveToken() {
  return getGoogleAccessToken() ?? await ensureDriveToken({ interactive: true })
}

async function parseJson(res: Response) {
  try {
    return await res.json() as Record<string, unknown>
  } catch {
    return {}
  }
}

function statusError(status: number, fallback: string): GDocsApiError {
  if (status === 401) return new GDocsApiError(401, 'Google session expired. Reconnect in Settings.')
  if (status === 403 || status === 404) return new GDocsApiError(status, FOLDER_HINT)
  return new GDocsApiError(status, fallback)
}

export async function createDriveFolder(name: string, parentId?: string): Promise<DriveFileResult> {
  const token = await driveToken()
  const meta: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  }
  if (parentId) meta.parents = [parentId]
  const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(meta),
  })
  if (!res.ok) throw statusError(res.status, `Could not create folder (${res.status})`)
  const json = await parseJson(res)
  const id = String(json.id ?? '')
  if (!id) throw new Error('Drive did not return a folder id.')
  return {
    id,
    name: String(json.name ?? name),
    webViewLink: typeof json.webViewLink === 'string' ? json.webViewLink : driveFolderWebLink(id),
  }
}

/** Create Fabula/<Project> under My Drive and return the project folder. */
export async function createFabulaProjectFolder(projectTitle: string): Promise<DriveFileResult> {
  const root = await createDriveFolder('Fabula')
  return createDriveFolder(projectTitle.trim() || 'Untitled', root.id)
}

export async function uploadTxtToDrive(opts: {
  name: string
  text: string
  folderId: string
  existingFileId?: string
}): Promise<DriveFileResult> {
  const token = await driveToken()

  if (opts.existingFileId) {
    try {
      return await patchTxtFile(token, opts.existingFileId, opts.text, opts.name)
    } catch (e) {
      if (!(e instanceof GDocsApiError) || e.status !== 404) throw e
      // fall through to create
    }
  }

  const { body, contentType } = buildDriveMultipart(
    {
      name: opts.name,
      mimeType: 'text/plain',
      parents: [opts.folderId],
    },
    opts.text,
  )

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType,
      },
      body,
    },
  )
  if (!res.ok) throw statusError(res.status, `Upload failed (${res.status})`)
  const json = await parseJson(res)
  const id = String(json.id ?? '')
  if (!id) throw new Error('Drive did not return a file id.')
  return {
    id,
    name: String(json.name ?? opts.name),
    webViewLink: typeof json.webViewLink === 'string'
      ? json.webViewLink
      : `https://drive.google.com/file/d/${id}/view`,
  }
}

async function patchTxtFile(
  token: string,
  fileId: string,
  text: string,
  name: string,
): Promise<DriveFileResult> {
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain; charset=UTF-8',
      },
      body: text,
    },
  )
  if (!res.ok) throw statusError(res.status, `Update failed (${res.status})`)
  const json = await parseJson(res)
  const id = String(json.id ?? fileId)
  return {
    id,
    name: String(json.name ?? name),
    webViewLink: typeof json.webViewLink === 'string'
      ? json.webViewLink
      : `https://drive.google.com/file/d/${id}/view`,
  }
}
