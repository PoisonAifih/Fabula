import { useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Library from './screens/Library'
import ProjectShell from './screens/ProjectShell'
import SettingsScreen from './screens/settings/SettingsScreen'
import HelpScreen from './screens/help/HelpScreen'
import NotFoundScreen from './screens/NotFoundScreen'
import { useOwnerBootstrap } from './api/owner'
import { helpLinkState, settingsLinkState } from './lib/navBack'
import { syncEngine } from './sync/engine'
import { useTheme } from './theme/useTheme'
import { Settings, X } from 'lucide-react'
import Button, { buttonClass } from './ui/Button'

function DriveResult() {
  const [message, setMessage] = useState('')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function show(event: Event) {
      clearTimeout(timer)
      setMessage((event as CustomEvent<string>).detail)
      timer = setTimeout(() => setMessage(''), 15000)
    }
    window.addEventListener('fabula:drive-result', show)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('fabula:drive-result', show)
    }
  }, [])
  return message ? (
    <div className="drive-result" role="status">
      {message}
      <Button variant="quiet" size="icon" aria-label="Dismiss" onClick={() => setMessage('')}><X size={16} /></Button>
    </div>
  ) : null
}

export default function App() {
  useOwnerBootstrap()
  const { cycle, label: themeName, switchHint } = useTheme()
  const location = useLocation()
  const path = location.pathname
  const onLibrary = path === '/'
  useEffect(() => {
    syncEngine.startIfSignedIn()
  }, [])
  return (
    <>
      <DriveResult />
      {onLibrary && (
        <div className="library-top-actions">
          <Link
            to="/help"
            state={helpLinkState(location.pathname, location.search)}
            className={buttonClass()}
            title="Help"
          >
            Help
          </Link>
          <Link
            to="/settings"
            state={settingsLinkState(location.pathname, location.search)}
            className={buttonClass({ size: 'icon' })}
            title="Settings"
            aria-label="Settings"
          >
            <Settings size={16} />
          </Link>
          <Button className="theme-toggle" onClick={cycle} title={switchHint} aria-label={switchHint}>
            {themeName}
          </Button>
        </div>
      )}
      <Routes>
        <Route path="/" element={<Library />} />
        <Route path="/settings" element={<SettingsScreen />} />
        <Route path="/help" element={<HelpScreen />} />
        <Route path="/p/:projectId" element={<Navigate to="overview" replace />} />
        <Route path="/p/:projectId/:tab" element={<ProjectShell />} />
        <Route path="/p/:projectId/:tab/:entityId" element={<ProjectShell />} />
        <Route path="*" element={<NotFoundScreen />} />
      </Routes>
    </>
  )
}
