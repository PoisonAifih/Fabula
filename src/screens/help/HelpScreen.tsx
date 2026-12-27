import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import BackLink from '../../components/BackLink'
import { settingsLinkState } from '../../lib/navBack'
import { SHORTCUTS } from '../../lib/shortcuts'
import {
  filterHelpSections, HELP_SECTIONS, type HelpBlock, type HelpLink,
} from './content'
import './help.css'
import Button from '../../ui/Button'
import { Input } from '../../ui/Field'

function HelpAnchor({ link }: { link: HelpLink }) {
  const location = useLocation()
  if (link.external || link.to.startsWith('./') || link.to.startsWith('http')) {
    return (
      <a className="help-link" href={link.to} target="_blank" rel="noopener noreferrer">
        {link.label}
      </a>
    )
  }
  const state = link.to === '/settings'
    ? settingsLinkState(location.pathname, location.search)
    : undefined
  return (
    <Link className="help-link" to={link.to} state={state}>
      {link.label}
    </Link>
  )
}

function RenderBlock({ block }: { block: HelpBlock }) {
  if (block.kind === 'subheading') {
    return <h3 className="help-subhead">{block.text}</h3>
  }
  if (block.kind === 'p') {
    return (
      <p className="help-p">
        {block.text}
        {block.link ? (
          <>
            {' '}
            <HelpAnchor link={block.link} />
          </>
        ) : null}
      </p>
    )
  }
  if (block.kind === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul'
    return (
      <Tag className="help-list">
        {block.items.map((item, idx) => (
          <li key={idx}>
            {item.lead ? <strong>{item.lead}: </strong> : null}
            {item.text}
            {item.link ? (
              <>
                {' '}
                <HelpAnchor link={item.link} />
              </>
            ) : null}
          </li>
        ))}
      </Tag>
    )
  }
  if (block.kind === 'links') {
    return (
      <div className="help-links-row">
        {block.items.map((link) => (
          <HelpAnchor key={`${link.to}:${link.label}`} link={link} />
        ))}
      </div>
    )
  }
  return (
    <div className="help-table-wrap">
      <table className="help-shortcuts">
        <thead>
          <tr>
            <th scope="col">Shortcut</th>
            <th scope="col">Where</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map((sc) => (
            <tr key={sc.id}>
              <td>
                <kbd>{sc.keys}</kbd>
                {sc.macKeys ? <span className="help-mac"> ({sc.macKeys})</span> : null}
              </td>
              <td className="help-scope">{sc.scope}</td>
              <td>{sc.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function HelpScreen() {
  const [query, setQuery] = useState('')
  const visible = useMemo(
    () => filterHelpSections(HELP_SECTIONS, query),
    [query],
  )

  const jumpTo = (id: string) => {
    const el = document.getElementById(id)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <main className="help page">
      <header className="help-head">
        <BackLink />
        <h1>Help</h1>
        <p className="help-lead">Plain answers for writing, saving, and posting with Fabula.</p>
        <div className="help-search">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search help topics (e.g. AO3, Google Drive, shortcuts)…"
            aria-label="Search help topics"
          />
          {query && (
            <Button onClick={() => setQuery('')}>
              Clear
            </Button>
          )}
        </div>
      </header>

      <div className="help-layout">
        <nav className="help-toc" aria-label="Help contents">
          <p className="help-toc-label">Contents</p>
          <ul>
            {visible.map((sec) => (
              <li key={sec.id}>
                <button
                  type="button"
                  className="help-toc-btn"
                  onClick={() => jumpTo(sec.id)}
                >
                  <em>{sec.number}</em> {sec.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="help-body">
          {visible.length === 0 ? (
            <div className="help-empty">
              <p>No help sections match &ldquo;{query.trim()}&rdquo;.</p>
              <Button onClick={() => setQuery('')}>
                Show all topics
              </Button>
            </div>
          ) : (
            visible.map((sec) => (
              <section key={sec.id} id={sec.id} className="help-section">
                <h2 className="section-label">
                  <em>{sec.number}</em> {sec.title}
                </h2>
                {sec.blocks.map((block, i) => (
                  <RenderBlock key={i} block={block} />
                ))}
              </section>
            ))
          )}
        </div>
      </div>
    </main>
  )
}
