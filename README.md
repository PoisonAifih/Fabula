<h1 align="center">
  <img src="docs/Screenshots/Title.png" alt="Fabula: Where your story takes shape">
</h1>

<p align="center">
  A workspace for writing long stories, with the cast, family trees, timelines and maps kept beside the chapters.<br>
  <a href="https://poisonaifih.github.io/Fabula/"><strong>Open Fabula in your browser</strong></a>
</p>

Nothing to install and no account needed. Your stories are saved in your browser, and you can sync them between devices with your own Google Drive.

## Writing

- Write chapters with comments and notes beside them.
- Spelling and grammar mistakes are marked in red as you type, checked on your device.
- Import from Word, plain text or Google Docs, and export when you're done.

| Rich text | HTML |
|---|---|
| ![The editor, with a spelling mistake marked in red and a suggested fix](docs/Screenshots/Editor.png) | ![The same chapter as raw HTML, ready to copy](docs/Screenshots/Editor%20HTML.png) |

### Styling your chapters

Style your chapters like on AO3, with work skins and click-to-open sections, and preview them before posting.

| Work skin | As published |
|---|---|
| ![Editing the CSS of a work skin](docs/Screenshots/Workskin%20CSS.png) | ![The same chapter previewed as it would look once posted](docs/Screenshots/Editor%20Published.png) |

## Keeping track of the story

### Family trees

Marriages, parents, siblings, cousins, distant ancestors and more each have their own line.

![A family tree with coloured lines and a legend](docs/Screenshots/Family%20Tree.png)

### Timelines

A single event or a block of time, on as many timelines as you need. A long block can hold a timeline of its own. They are saved as events.

![A timeline with one marker and three blocks](docs/Screenshots/Timeline.png)

### And also

![A story's overview page, with every section listed in the sidebar](docs/Screenshots/Menus.png)

- **Characters:** profiles and relationships, with names found in your chapters
- **Archive:** your places, items, and events, with their details
- **Timetables:** who is where, day by day
- **Universe map:** a board to pin everything and tie it together
- **Notes:** all your notes in one place

## Your stories stay yours

- Clearing your browser data deletes your stories, so turn on sync or download a backup.
- Google Drive sync uses a hidden Fabula folder. It can't see your other files.
- You can download everything as one backup file.

More in [Privacy & Terms](https://poisonaifih.github.io/Fabula/privacy.html).

## Running it yourself

You need [Node.js](https://nodejs.org/).

```sh
git clone https://github.com/PoisonAifih/Fabula.git
cd Fabula
npm install
npm run dev
```

`npm run build` makes the website in `dist/`. `npm run tauri dev` opens the desktop version, which also needs [Rust and Tauri's requirements](https://tauri.app/start/prerequisites/).

Google login needs your own Google client ID, set as `VITE_GOOGLE_CLIENT_ID`. Everything else works without it.

## Built with

React, TypeScript, Vite, Dexie, Tiptap, React Flow and Tauri.

## Licence

Copyright © 2026 PoisonAifih

Fabula is free software under the [GNU Affero General Public License v3.0](LICENSE) or any later version. You can use it, change it and share it. If you share a changed version, or run one as a website for other people, you have to offer its source code under the same licence.

The licence covers Fabula's code. Stories written in Fabula, including the one in the screenshots, belong to their authors.
