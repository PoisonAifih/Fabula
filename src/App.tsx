import { Navigate, Route, Routes } from 'react-router-dom'
import Library from './screens/Library'
import ProjectShell from './screens/ProjectShell'
import { useTheme } from './theme/useTheme'

export default function App() {
  const { theme, toggle } = useTheme()
  return (
    <>
      <button className="theme-toggle btn" onClick={toggle} title="Switch theme">
        {theme === 'dark' ? 'Parchment' : 'Leather'}
      </button>
      <Routes>
        <Route path="/" element={<Library />} />
        <Route path="/p/:projectId" element={<Navigate to="overview" replace />} />
        <Route path="/p/:projectId/:tab" element={<ProjectShell />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
