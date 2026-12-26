import { Link } from 'react-router-dom'
import { useEffect } from 'react'
import { ChevronLeft } from 'lucide-react'

const TITLE = '404 — Fabula'
const HEADING = '404'
const BODY = 'Page not found'

export default function NotFoundScreen() {
  useEffect(() => {
    const prev = document.title
    document.title = TITLE
    return () => { document.title = prev }
  }, [])

  return (
    <main className="page" style={{ textAlign: 'center', paddingTop: '12vh' }}>
      <p
        style={{
          fontFamily: 'var(--font-display, serif)',
          fontSize: '4.5rem',
          margin: 0,
          letterSpacing: '0.06em',
          opacity: 0.85,
        }}
      >
        {HEADING}
      </p>
      <p className="hand" style={{ marginTop: 8 }}>{BODY}</p>
      <p style={{ marginTop: 24 }}>
        <Link to="/" className="back"><ChevronLeft size={16} />Back to Library</Link>
      </p>
    </main>
  )
}
