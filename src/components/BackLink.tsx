import { Link, useLocation, useNavigate } from 'react-router-dom'
import { resolveBackTarget, type BackLocationState } from '../lib/navBack'
import { ChevronLeft } from 'lucide-react'

export default function BackLink({ className = 'back' }: { className?: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const state = (location.state ?? {}) as BackLocationState
  const target = resolveBackTarget({
    stateFrom: state.from,
    currentPath: location.pathname,
    historyLength: typeof window !== 'undefined' ? window.history.length : 1,
    historyIndex: typeof window !== 'undefined'
      ? (window.history.state as { idx?: number } | null)?.idx
      : undefined,
  })

  if (target.kind === 'history') {
    return (
      <button
        type="button"
        className={className}
        onClick={() => navigate(-1)}
      >
        <ChevronLeft size={16} />Back
      </button>
    )
  }

  return (
    <Link to={target.path} className={className}>
      <ChevronLeft size={16} />Back to {target.label}
    </Link>
  )
}
