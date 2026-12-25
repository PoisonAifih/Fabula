import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import './theme/theme.css'
import './phone/phone.css'
import { inPhoneApp } from './lib/phoneApp'
import { startPhoneBridge } from './phone/bridge'

try {
  void navigator.storage?.persist?.()
} catch { /* */ }

if (inPhoneApp) startPhoneBridge()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
