import { useState } from 'react'
import { faviconUrl, parseSafeHttpUrl } from '../../db/references'

export default function Favicon({ url }: { url: string }) {
  const [broken, setBroken] = useState(false)
  const parsed = parseSafeHttpUrl(url)
  if (!parsed || broken) {
    return <span className="ref-favicon" aria-hidden><span className="glyph">✉</span></span>
  }
  return (
    <span className="ref-favicon" aria-hidden>
      <img src={faviconUrl(parsed)} alt="" onError={() => setBroken(true)} />
    </span>
  )
}
