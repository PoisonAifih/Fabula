<p align="center">
  <img src="public/mark.png" alt="" width="96">
</p>

<h1 align="center">Fabula</h1>

<p align="center">
  A notebook for writing long stories, with the cast, family trees, timelines and maps kept beside the chapters.<br>
  <a href="https://poisonaifih.github.io/Fabula/"><strong>Open Fabula in your browser</strong></a>
</p>

There is nothing to install and no account to make. Your stories are saved in your own browser. If you want them on more than one device, you can sync them through your own Google Drive.

## Writing

- Write chapters with formatting, comments and notes beside the draft.
- Spelling, grammar and punctuation mistakes are marked in red as you type. The built-in checker runs on your device.
- Import from Word, plain text or Google Docs, and export when you are done.

| Rich text | HTML |
|---|---|
| ![The editor, with a spelling mistake marked in red and a suggested fix](docs/Screenshots/Editor.png) | ![The same chapter as raw HTML, ready to copy](docs/Screenshots/Editor%20HTML.png) |

### Styling your chapters

Fabula has features to help with styling, like in AO3. Write a work skin in CSS, add click-to-open sections, and preview the chapter as it would look once posted.

| Work skin | As published |
|---|---|
| ![Editing the CSS of a work skin](docs/Screenshots/Workskin%20CSS.png) | ![The same chapter previewed as it would look once posted](docs/Screenshots/Editor%20Published.png) |

## Keeping track of the story

### Family trees

Marriages, parents, siblings, cousins, distant ancestors and reincarnations each have their own line. Drag cards where you want them, or let Fabula tidy the chart.

![A family tree with coloured lines and a legend](docs/Screenshots/Family%20Tree.png)

### Timelines

Single moments and longer stretches of time, on as many timelines as you need. A long block can hold a timeline of its own.

![A timeline with one marker and three blocks](docs/Screenshots/Timeline.png)

### And also

![A story's overview page, with every section listed in the sidebar](docs/Screenshots/Menus.png)

- **Characters:** profiles, relationships, and names picked out of your chapters
- **Archive:** a page for every place, item and event, with a picture, a description and your own fields
- **Timetables:** who is where, day by day
- **Universe map:** boards where you pin characters, places, items and events, and tie them together
- **Notes:** every note in one place, linked to chapters, characters and events

## Your stories stay yours

- Stories are kept in your browser. Clearing its site data deletes them, so turn on sync or download a backup.
- Google Drive sync uses a hidden folder that belongs to Fabula. It can't see your other Drive files.
- You can download everything as one backup file at any time.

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
