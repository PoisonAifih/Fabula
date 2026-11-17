import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Library from './screens/Library'
import ProjectShell from './screens/ProjectShell'
import { useTheme } from './theme/useTheme'

export default function App() {
  const { theme, toggle } = useTheme()
  const onLibrary = useLocation().pathname === '/'
  return (
    <>
      {onLibrary && (
        <button className="theme-toggle btn" onClick={toggle} title="Switch theme">
          {theme === 'dark' ? 'Parchment' : 'Leather'}
        </button>
      )}
      <Routes>
        <Route path="/" element={<Library />} />
        <Route path="/p/:projectId" element={<Navigate to="overview" replace />} />
        <Route path="/p/:projectId/:tab" element={<ProjectShell />} />
        <Route path="/p/:projectId/:tab/:entityId" element={<ProjectShell />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
