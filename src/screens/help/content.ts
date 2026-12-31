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
        text: 'Fabula is a writing and story-organization workspace that runs directly in your browser that lets you manage multiple stories. You have three theme options such as: Leather, Parchment, and Obsidian. And the sidebar shall be your main way of navigating between menus.',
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
          { text: 'Click "Create" to open your story notebook.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Tabs inside a story',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Overview', text: 'Your title page, story calendar, and a count of everything in the story.' },
          { lead: 'Characters', text: 'Profiles and relationships. "Detect from story" finds names in your chapters.' },
          { lead: 'Family Trees', text: 'See how characters are related. Click a card or line to edit it, drag cards to move them, and right-click a card to connect it to another.' },
          { lead: 'Archive', text: 'Your places, items and events. Pick a tab, add one, and fill in its details.' },
          { lead: 'Timelines', text: 'Put events in order on your story calendar. Add a marker for a single event, or a block for something longer.' },
          { lead: 'Timetables', text: 'Plan who is where, day by day.' },
          { lead: 'Universe Map', text: 'A board where you pin characters, places, items, events and notes, then tie them together.' },
          { lead: 'Notes', text: 'All your notes in one place. Connect them to chapters, characters, events or places.' },
          { lead: 'Editor', text: 'Write your chapters, check them, and preview how they will look.' },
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
        text: 'Your stories are saved in this browser, on this device. Clearing your browser data deletes them, so turn on sync or download a backup.',
      },
      {
        kind: 'subheading',
        text: 'Backups',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Download a backup file', text: 'In the Library, open Backup and choose Export all.' },
          { lead: 'Export this story', text: 'Use the button at the bottom of the sidebar to save just one story.' },
          { lead: 'Restore a backup', text: 'Import file… adds the backup to what you have. Import as copy… keeps it separate.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Google Drive sync',
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          { text: 'Open Settings → Save your work.', link: { label: 'Go to Settings', to: '/settings' } },
          { text: 'Choose "Sync with Google Drive (recommended)".' },
          { text: 'Click Connect and allow it in the Google window.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Using another device',
      },
      {
        kind: 'p',
        text: 'Do the same steps there with the same Google account. Your stories will appear after it syncs.',
      },
      {
        kind: 'subheading',
        text: 'What Fabula can see',
      },
      {
        kind: 'p',
        text: 'Sync uses a hidden Fabula folder in your Drive. It cannot see your other files.',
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
          { lead: 'Write', text: 'Where you write and format your chapter.' },
          { lead: 'HTML', text: 'See, edit or copy the chapter as HTML.' },
          { lead: 'As published', text: 'Preview the chapter as it would look on AO3.' },
          { lead: 'Pasting', text: 'Pasted text comes in plain. To keep its formatting, use Import, Link Google Doc, or the HTML view.' },
          { lead: 'Click-to-open sections', text: 'Hide text until the reader clicks. Select the line to click and the text to hide, then press the click-to-open button.' },
          { lead: 'Work skin', text: 'Add your own CSS to style things like letters and text messages.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Page layout and zoom',
      },
      {
        kind: 'p',
        text: 'Choose Pageless or Page view in the toolbar. Zoom there too, or hold Ctrl and scroll.',
      },
      {
        kind: 'subheading',
        text: 'Chapters',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Chapter list', text: 'Click + New to add a chapter. Drag chapters to reorder them.' },
          { lead: 'Paste text', text: 'Check spelling and grammar on any text without making a chapter.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'Checking, notes and saving',
      },
      {
        kind: 'list',
        items: [
          { lead: 'Red marks', text: 'Possible mistakes are underlined in red. Click one to fix or ignore it. You can turn this off in Settings, under Grammar.' },
          { lead: 'Check panel', text: 'Lists the mistakes in your chapter. Checking happens on your device.' },
          { lead: 'Comments', text: 'Select some text and add a comment for yourself.' },
          { lead: 'Notes', text: 'Keep your notes open beside the chapter. They are also on the Notes page.' },
          { lead: 'Save menu', text: 'Save this chapter or all of them to Google Drive.' },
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
          { lead: 'Copy HTML', text: 'Open the HTML view, click Copy, and paste it into AO3’s HTML editor.' },
          { lead: 'Work skin', text: 'If you made one, copy its CSS into a work skin on AO3.' },
          { lead: 'Check “Removed by AO3 rules”', text: 'Open As published. Anything AO3 would remove is listed above the preview.' },
        ],
      },
      {
        kind: 'subheading',
        text: 'What can still differ on AO3',
      },
      {
        kind: 'p',
        text: 'Fonts and spacing may look a little different, because AO3 and its readers can use their own skins.',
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
        text: 'On a Mac, use ⌘ for Ctrl and ⌥ for Alt.',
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
        text: 'Bring a Google Doc into your story from the Editor with Link Google Doc…',
      },
      {
        kind: 'list',
        items: [
          {
            lead: 'Public docs',
            text: 'If the doc is shared as "Anyone with the link", paste its link and click Fetch tabs. If Fabula asks for an API key, add one in Settings, under Google Docs.',
          },
          {
            lead: 'Private docs',
            text: 'Click Connect Google first. Fabula can read your docs but not change them.',
          },
          {
            lead: 'Tabs',
            text: 'Choose which tabs become chapters or notes, and which to ignore. Use Re-sync to get newer text later.',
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
            text: 'Check your internet, then click Sync now in Settings. If it asks, click Log in again.',
          },
          {
            lead: 'It asks me to log in again',
            text: 'Google needs this about once an hour. Click Log in again. Staying logged in to Google in this browser helps it happen by itself.',
          },
          {
            lead: 'Connect does nothing',
            text: 'Your browser may have blocked the Google window. Allow pop-ups for this site and try again.',
          },
          {
            lead: 'My other device shows nothing',
            text: 'Use the same Google account on both, and sync the first device before the second.',
          },
          {
            lead: 'I cleared my browser data',
            text: 'Connect Google Drive again, or import your latest backup. Stories that were never synced or backed up can’t be recovered.',
          },
          {
            lead: 'Desktop app and website',
            text: 'They keep separate stories. Use a backup file to move stories between them. Google login only works on the website.',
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
        text: `Fabula v${APP_VERSION} runs in your browser, and your stories stay with you. There is also a desktop version.`,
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
