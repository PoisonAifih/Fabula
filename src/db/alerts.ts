import { db, newId } from './db'
import type { ArchivistAlert, ID } from './schema'

const now = () => Date.now()

export function alertFingerprint(
  kind: 'rule' | 'ai',
  title: string,
  sourceIds: ID[],
) {
  const sorted = [...sourceIds].sort().join(',')
  const raw = `${kind}|${title.trim()}|${sorted}`
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

export function listAlerts(projectId: ID) {
  return db.alerts
    .where('projectId').equals(projectId)
    .filter((a) => !a.deletedAt)
    .toArray()
}

export function listOpenAlerts(projectId: ID) {
  return db.alerts
    .where('projectId').equals(projectId)
    .filter((a) => !a.deletedAt && a.status === 'open')
    .toArray()
}

export function listAlertsForSource(projectId: ID, sourceId: ID) {
  return db.alerts
    .where('projectId').equals(projectId)
    .filter((a) => !a.deletedAt && a.status === 'open' && a.sourceIds.includes(sourceId))
    .toArray()
}

export type AlertDraft = {
  projectId: ID
  severity: ArchivistAlert['severity']
  title: string
  detail: string
  sourceIds: ID[]
  kind: 'rule' | 'ai'
  fix?: string
}

/** Upsert by fingerprint. Won't resurrect dismissed/intentional. Returns action taken. */
export async function upsertAlert(draft: AlertDraft): Promise<'created' | 'updated' | 'skipped'> {
  const fingerprint = alertFingerprint(draft.kind, draft.title, draft.sourceIds)
  const existing = await db.alerts
    .where('projectId').equals(draft.projectId)
    .filter((a) => !a.deletedAt && a.fingerprint === fingerprint)
    .first()

  if (existing) {
    if (existing.status === 'dismissed' || existing.status === 'intentional') {
      return 'skipped'
    }
    const t = now()
    await db.alerts.update(existing.id, {
      severity: draft.severity,
      title: draft.title,
      detail: draft.detail,
      sourceIds: draft.sourceIds,
      fix: draft.fix,
      kind: draft.kind,
      status: existing.status === 'fixed' ? 'open' : existing.status,
      updatedAt: t,
    })
    return 'updated'
  }

  const t = now()
  const row: ArchivistAlert = {
    id: newId(),
    projectId: draft.projectId,
    severity: draft.severity,
    title: draft.title,
    detail: draft.detail,
    sourceIds: draft.sourceIds,
    status: 'open',
    fix: draft.fix,
    kind: draft.kind,
    fingerprint,
    createdAt: t,
    updatedAt: t,
  }
  await db.alerts.add(row)
  return 'created'
}

export async function setAlertStatus(
  id: ID,
  status: ArchivistAlert['status'],
  note?: string,
) {
  const t = now()
  if (note === undefined) {
    return db.alerts.update(id, { status, updatedAt: t })
  }
  if (!note) {
    await db.alerts.update(id, { status, updatedAt: t })
    await db.alerts.where('id').equals(id).modify((row) => {
      delete (row as { note?: string }).note
    })
    return
  }
  return db.alerts.update(id, { status, note, updatedAt: t })
}

export function deleteAlert(id: ID) {
  const t = now()
  return db.alerts.update(id, { deletedAt: t, updatedAt: t })
}

/** Mark rule alerts fixed when their fingerprint is no longer active. */
export async function fixMissingRuleAlerts(projectId: ID, activeFingerprints: Set<string>) {
  const rules = await db.alerts
    .where('projectId').equals(projectId)
    .filter((a) => !a.deletedAt && a.kind === 'rule' && a.status === 'open')
    .toArray()
  const t = now()
  let n = 0
  for (const a of rules) {
    if (!activeFingerprints.has(a.fingerprint)) {
      await db.alerts.update(a.id, { status: 'fixed', updatedAt: t })
      n++
    }
  }
  return n
}
