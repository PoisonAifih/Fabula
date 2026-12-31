import { MADE_WITH } from '../../lib/madeWith'
import { SHORTCUTS } from '../../lib/shortcuts'

export const APP_VERSION = '0.1.0'

export type HelpLink = {
  label: string
  to: string
  external?: boolean
}

export type HelpListItem = {
  lead?: string
  text: string
  link?: HelpLink
}

export type HelpBlock =
  | { kind: 'p'; text: string; link?: HelpLink }
  | { kind: 'subheading'; text: string }
  | { kind: 'list'; ordered?: boolean; items: readonly HelpListItem[] }
  | { kind: 'shortcuts' }
  | { kind: 'links'; items: readonly HelpLink[] }

export type HelpSection = {
  id: string
  number: string
  title: string
  blocks: readonly HelpBlock[]
}

export const HELP_SECTIONS: readonly HelpSection[] = [
  {
    id: 'getting-started',
    number: '01',
    title: 'Getting started',
    blocks: [
      {
        kind: 'p',
        text: 'Fabula is a writing and story-organization workspace that runs directly in your browser. Your shelf of stories lives on the Library screen. Leather, Parchment, and Obsidian themes are on the Library header, the story sidebar, and Settings. The theme button names the theme in use; click it to move to the next one.',
        link: { label: 'Open Library', to: '/' },
      },
      {
        kind: 'subheading',
        text: 'Creating a story',
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          { text: 'From the Library, click "Begin a new story".' },
          { text: 'Enter a title, an optional subtitle, and pick a cover binding.' },
          { text: 'Click "Bind the book" to open your story notebook.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Tabs inside a story',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Overview', text: 'Title page, story calendar settings, and counts for everything in the story.' },
          { lead: 'Characters', text: 'Cast profiles, relationships, and character detection across chapters.' },
          { lead: 'Family Trees', text: 'Visual family trees and lineage diagrams. Click a card or a line to edit it. Drag a card to put it where you like, or nudge a focused card with the arrow keys; Tidy up returns the chart to its own arrangement. Right-click a card, choose Connect to, then click another card. Line colours and the legend show each relation type. Delete removes a selected line, and asks which parent when two parent lines share the same stroke.' },
          { lead: 'Archive', text: 'Places, items and events, each with its own page for a picture, description, custom fields and a secret. An event also lists who is there and where it happens. Events are shared with Timelines.' },
          { lead: 'Timelines', text: 'Plot timelines and dated events anchored to your story calendar.' },
          { lead: 'Timetables', text: 'Day-by-day or repeating schedules for characters and scenes.' },
          { lead: 'Universe Map', text: 'Boards where you pin characters, events, places, items and notes, and tie them together with string.' },
          { lead: 'Notes', text: 'Every note in one place, for the whole story or a chapter. Give each a header and body, add a link if you like, and tag it or connect it to characters, events, and places.' },
          { lead: 'Editor', text: 'Chapter list, drafting editor, HTML & AO3 preview, checks, comments, and notes.' },
        ],
      },
    ],
  },
  {
    id: 'saving-your-work',
    number: '02',
    title: 'Saving your work',
    blocks: [
      {
        kind: 'p',
        text: 'By default, your stories are stored locally in this browser on this device. Clearing browser site data or switching devices will not carry them over unless you enable sync or download a backup.',
      },
      {
        kind: 'subheading',
        text: 'Backups',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Download a backup file', text: 'Export your entire library as a JSON file from Library → Backup → Export all, or from Settings → Save your work / Backup.' },
          { lead: 'Export this story', text: 'Export a single story from the bottom of the project sidebar.' },
          { lead: 'Restore a backup', text: 'Use Import file… (Merge) to combine with existing stories, or Import as copy… to keep separate copies.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Google Drive sync (step by step)',
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          { text: 'Open Settings → Save your work.', link: { label: 'Go to Settings', to: '/settings' } },
          { text: 'Choose "Sync with Google Drive (recommended)".' },
          { text: 'Click Connect and approve in the Google window.' },
          { text: 'Your stories upload to a hidden Fabula app folder inside your own Google Drive.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Syncing a second device',
      },
      {
        kind: 'p',
        text: 'Open Fabula on the second device, go to Settings → Save your work, choose Google Drive, and click Connect with the same Google account. Your stories appear automatically once sync completes.',
      },
      {
        kind: 'subheading',
        text: 'What sync never touches',
      },
      {
        kind: 'p',
        text: 'Google Drive sync uses a hidden app-only folder (drive.appdata) and cannot see or modify your other Drive files. If you configure your own storage bucket under Advanced, those bucket keys stay in your browser profile and are never synced elsewhere.',
      },
      {
        kind: 'links',
        items: [
          { label: 'Open Settings', to: '/settings' },
          { label: 'Read the Privacy Policy & Terms', to: './privacy.html', external: true },
        ],
      },
    ],
  },
  {
    id: 'editor',
    number: '03',
    title: 'Writing in the Editor',
    blocks: [
      {
        kind: 'subheading',
        text: 'Editor views',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Write', text: 'Rich text drafting with headings, emphasis, alignment, and character mentions.' },
          { lead: 'HTML', text: 'View, edit, or copy the chapter HTML. Unsupported tags are removed while keeping their text.' },
          { lead: 'As published', text: 'Preview how the chapter looks with AO3 rules and your work skin applied.' },
          { lead: 'Pasting', text: 'Text pasted into Write from anywhere else comes in plain, without its fonts, bold, links or layout. Text you move around inside Fabula keeps its formatting. To bring formatting in, use Import, Link Google Doc, or the HTML view.' },
          { lead: 'Click-to-open sections', text: 'In Write, select the line readers will click together with the text to hide, then press the click-to-open button in the toolbar. As published shows it closed until clicked, as on AO3.' },
          { lead: 'Work skin', text: 'Write custom CSS scoped under #workskin for letters, messages, or special formatting.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Page layout and zoom',
      },
      {
        kind: 'p',
        text: 'Switch between Pageless and Page view from the Editor toolbar (on wide screens, Page view also lets you pick paper size and margins). Adjust zoom using the toolbar controls, keyboard shortcuts, or Ctrl/⌘ + mouse wheel.',
      },
      {
        kind: 'subheading',
        text: 'Chapters and Paste text',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Chapter list', text: 'Click + New to create a chapter. Drag chapters by the grip handle — or focus a chapter and press Alt+↑ / Alt+↓ — to reorder them.' },
          { lead: 'Paste text', text: 'Open Paste text in the chapter rail to paste any passage and run the spelling and grammar checker without creating a chapter.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Side panels and Save menu',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Red marks', text: 'Spelling, grammar and punctuation mistakes are underlined in red while you write. Click a marked word, or press Alt+Enter with the cursor in it, to fix or ignore it; switch this off under Settings, Grammar.' },
          { lead: 'Check panel', text: 'Checks spelling and grammar on your device, using a dictionary, fixed rules and a small trained model that picks between mixed-up words.' },
          { lead: 'Comments', text: 'Select text and add inline comments (Ctrl+Alt+M) to leave revision notes for yourself.' },
          { lead: 'Notes', text: 'Keep chapter and story notes open beside your draft (Ctrl+Alt+N). The same notes, and the others for that chapter, are on the Notes page.' },
          { lead: 'Save menu', text: 'Use Save ▾ to save the current chapter or all chapters to a Google Drive folder, or press Ctrl+Shift+S to save locally and sync/export everywhere.' },
        ],
      },
    ],
  },
  {
    id: 'ao3',
    number: '04',
    title: 'Posting on AO3',
    blocks: [
      {
        kind: 'list',
        ordered: true,
        items: [
          { lead: 'Copy HTML', text: 'Switch to the HTML tab in the Editor and click Copy, then paste into AO3’s HTML editor.' },
          { lead: 'Work skin', text: 'If your story uses custom styling, copy your CSS from the Work skin tab into a work skin on AO3 (selectors are scoped under #workskin).' },
          { lead: 'Check “Removed by AO3 rules”', text: 'Open the As published tab. If any tags, attributes, or CSS rules would be stripped by AO3, Fabula lists them above the preview.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'What can still differ on AO3',
      },
      {
        kind: 'p',
        text: 'The As published preview applies AO3’s HTML and CSS rules inside an isolated frame, but AO3’s own site skin, reader custom skins, default fonts, and line spacing can still cause small visual differences after posting.',
      },
    ],
  },
  {
    id: 'shortcuts',
    number: '05',
    title: 'Keyboard shortcuts',
    blocks: [
      {
        kind: 'p',
        text: 'On macOS, use ⌘ in place of Ctrl and ⌥ in place of Alt.',
      },
      {
        kind: 'shortcuts',
      },
    ],
  },
  {
    id: 'google-docs',
    number: '06',
    title: 'Google Docs',
    blocks: [
      {
        kind: 'p',
        text: 'You can import a Google Doc (including one with several tabs) into your story from Editor → Link Google Doc…',
      },
      {
        kind: 'list',
        items: [
          {
            lead: 'Public docs (no log in)',
            text: 'If a Google Doc is shared as "Anyone with the link", paste its URL and click Fetch tabs. Fabula reads it without asking you to log in to Google (when an API key is configured on the site or in Settings → Google Docs → Advanced).',
          },
          {
            lead: 'Private docs (Connect Google)',
            text: 'For private docs, connect your Google account in Settings → Google Docs or click Connect Google in the Link Google Doc dialog. Fabula requests read-only access (documents.readonly) only when you connect.',
          },
          {
            lead: 'Tabs and re-syncing',
            text: 'Choose whether each tab becomes a Chapter, Notes, or Ignored. Tabs starting with "!" or nested sub-tabs default to Notes. Use Re-sync to pull updated text later.',
          },
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    number: '07',
    title: 'Troubleshooting',
    blocks: [
      {
        kind: 'list',
        items: [
          {
            lead: '“Syncing…” looks stuck',
            text: 'Check that you are online, then click Sync now in Settings → Save your work. If Google Drive needs confirmation again, click Log in again.',
          },
          {
            lead: 'Log in again chip appears',
            text: 'Browsers expire Google log in tokens about once an hour. Click the Log in again chip (or Log in again in Settings) for a one-click refresh; staying logged in to Google in the same browser helps keep it automatic.',
          },
          {
            lead: 'Blocked pop-ups',
            text: 'If clicking Connect does nothing, your browser blocked the Google log in window. Allow pop-ups for this site in the address bar and try again.',
          },
          {
            lead: 'Second device shows nothing',
            text: 'Confirm both devices selected Google Drive in Settings → Save your work, connected the exact same Google account, and completed a sync on the first device.',
          },
          {
            lead: 'Text missing after clearing browser data',
            text: 'Clearing browser storage deletes local unsynced stories. Log in again to Google Drive sync in Settings, or restore your latest backup JSON file via Settings → Backup.',
          },
          {
            lead: 'Desktop app vs website',
            text: 'The desktop app and the web browser keep separate local libraries. Use Google Drive sync or backup export/import to move stories between them. Google log in pop-ups are only available in the web version.',
          },
        ],
      },
    ],
  },
  {
    id: 'about',
    number: '08',
    title: 'About',
    blocks: [
      {
        kind: 'p',
        text: `Fabula v${APP_VERSION} runs locally in your browser so your stories stay under your control. A desktop app build is also supported with the same local workspace.`,
      },
      {
        kind: 'p',
        text: MADE_WITH,
      },
      {
        kind: 'links',
        items: [
          { label: 'Privacy & Terms', to: './privacy.html', external: true },
          { label: 'Settings', to: '/settings' },
          { label: 'Library', to: '/' },
        ],
      },
    ],
  },
] as const

export function helpSectionSearchText(section: HelpSection): string {
  const parts: string[] = [section.title, section.id]
  for (const block of section.blocks) {
    if (block.kind === 'p' || block.kind === 'subheading') {
      parts.push(block.text)
      if (block.kind === 'p' && block.link) parts.push(block.link.label)
    } else if (block.kind === 'list') {
      for (const item of block.items) {
        if (item.lead) parts.push(item.lead)
        parts.push(item.text)
        if (item.link) parts.push(item.link.label)
      }
    } else if (block.kind === 'links') {
      for (const link of block.items) parts.push(link.label)
    } else if (block.kind === 'shortcuts') {
      for (const sc of SHORTCUTS) {
        parts.push(sc.keys, sc.macKeys ?? '', sc.scope, sc.description)
      }
    }
  }
  return parts.join(' ').toLowerCase()
}

export function filterHelpSections(
  sections: readonly HelpSection[],
  query: string,
): HelpSection[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...sections]
  const terms = q.split(/\s+/).filter(Boolean)
  return sections.filter((section) => {
    const hay = helpSectionSearchText(section)
    return terms.every((t) => hay.includes(t))
  })
}

export function collectHelpLinks(sections: readonly HelpSection[]): HelpLink[] {
  const links: HelpLink[] = []
  for (const section of sections) {
    for (const block of section.blocks) {
      if (block.kind === 'p' && block.link) links.push(block.link)
      else if (block.kind === 'list') {
        for (const item of block.items) {
          if (item.link) links.push(item.link)
        }
      } else if (block.kind === 'links') {
        links.push(...block.items)
      }
    }
  }
  return links
}
