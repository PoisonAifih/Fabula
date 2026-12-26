import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listAlertsForSource } from '../db/alerts'
import type { ID } from '../db/schema'
import '../screens/archivist/archivist.css'
import { TriangleAlert } from 'lucide-react'

export default function AlertBadge({
  projectId, sourceId,
}: {
  projectId: ID
  sourceId: ID
}) {
  const alerts = useLiveQuery(
    () => listAlertsForSource(projectId, sourceId),
    [projectId, sourceId],
    [],
  )
  const count = alerts.length
  if (count <= 0) return null
  return (
    <Link
      className="arch-badge"
      to={`/p/${projectId}/archivist`}
      title={`${count} open Archivist alert${count === 1 ? '' : 's'}`}
      aria-label={`${count} open Archivist alert${count === 1 ? '' : 's'}`}
    >
      <TriangleAlert size={14} /> {count}
    </Link>
  )
}
