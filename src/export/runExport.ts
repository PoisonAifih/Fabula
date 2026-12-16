import { buildDocxBlob } from './docxExport'
import { downloadBlob, downloadText } from './download'
import { buildHtmlExport, buildMdExport } from './htmlExport'
import { chaptersForScope } from './select'
import { buildTxtExport } from './txtExport'
import type { ExportRequest, ExportResult } from './types'

export async function buildExport(req: ExportRequest): Promise<ExportResult> {
  const chapters = chaptersForScope(req)
  if (!chapters.length) throw new Error('Nothing to export.')

  if (req.format === 'txt') {
    const { filename, text } = buildTxtExport({
      project: req.project,
      chapters,
      txt: req.txt,
      titlePage: req.docx?.titlePage,
      author: req.author,
    })
    return {
      filename,
      mime: 'text/plain;charset=utf-8',
      blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
    }
  }

  if (req.format === 'html') {
    const { filename, html } = buildHtmlExport({
      project: req.project,
      chapters,
      includeWorkSkin: req.includeWorkSkin,
      titlePage: req.docx?.titlePage,
      author: req.author,
      nameById: req.nameById,
    })
    return {
      filename,
      mime: 'text/html;charset=utf-8',
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
    }
  }

  if (req.format === 'md') {
    const { filename, md } = buildMdExport({
      project: req.project,
      chapters,
      titlePage: req.docx?.titlePage,
      author: req.author,
    })
    return {
      filename,
      mime: 'text/markdown;charset=utf-8',
      blob: new Blob([md], { type: 'text/markdown;charset=utf-8' }),
    }
  }

  const { filename, blob } = await buildDocxBlob({
    project: req.project,
    chapters,
    docx: req.docx,
    author: req.author,
  })
  return { filename, mime: blob.type, blob }
}

export async function downloadExport(req: ExportRequest): Promise<ExportResult> {
  const result = await buildExport(req)
  if (req.format === 'txt' || req.format === 'md' || req.format === 'html') {
    const text = await result.blob.text()
    downloadText(result.filename, text, result.mime)
  } else {
    downloadBlob(result.filename, result.blob)
  }
  return result
}
