# Tamiza

A personal job-search tracker: a table of opportunities with columns you define
yourself (organized into tabs, so a wide table stays readable), and a research
chat with Gemini - linked to one opportunity, several at once, or none - shown
as floating panels docked to the side of the screen.

The table is the only thing that's kept long-term. A chat is a scratchpad for
figuring things out with Gemini; nothing in it is saved anywhere until you
explicitly pull it into the table, and review/edit it, with "Update table
from this chat".

## How it works

- **No server, no login.** This is a static site. The table (rows, columns,
  tabs) is the only thing stored - in this browser's IndexedDB/localStorage,
  on this device only. There is no sync between devices.
- **Chats are not saved.** Closing a chat panel (or reloading the page)
  discards whatever wasn't already applied to the table. There's no archive
  of past conversations to come back to - the table itself is the record.
  See "Why chats aren't saved" below for the reasoning and what it means in
  practice.
- **BYOK (Bring Your Own Key).** The chat calls Google's Gemini API directly
  from the browser, using your own API key. The key is stored in this
  browser's localStorage only, never passed through any server of mine or
  yours.
- Get a free key at [Google AI Studio](https://aistudio.google.com/apikey).

## Running it locally

There's no build step. Either open `index.html` directly in a browser, or run
a small static server (recommended, so ES modules load without CORS issues in
some browsers):

```bash
npm start
```

(nothing to install first - it runs `npx serve .`, which fetches the server on demand)

## Deploying to GitHub Pages

A workflow is already set up under `.github/workflows/deploy.yml`. After
pushing to `main`:

1. Go to the repo's Settings → Pages
2. Under "Build and deployment" → Source, choose **GitHub Actions**
3. The workflow runs automatically on every push and publishes the site

## Project layout

```
index.html           Entry point - all static markup
css/base.css          Design tokens (light/dark), resets, topbar/buttons
css/table.css         The table body: layout, rows, cells, the inline cell editor, resize handles
css/tableHeader.css   The tab bar and column headers
css/tableMenus.css    The column / cell / tab menus
css/chat.css          The floating chat panel(s)
css/modals.css        Every modal overlay (add-opportunity, settings, confirm, API key, ...)
css/review.css        The review/approve screen for table updates
js/app.js             Start-up and wiring: boot, sorting, rendering, settings, Excel import/export
js/state.js           The shared in-memory state object
js/rowsAndColumns.js  Rows (add, edit, star, hide, move, copy) and columns / tabs
js/chat.js            Chat logic: open/close, send messages, "Update table", panel resize
js/db.js              IndexedDB - rows (opportunities) only; chats are never persisted
js/storage.js         localStorage - API key, column schema, tab/group schema, text direction, panel side
js/gemini.js          Gemini API calls (chat with web search, and JSON extraction
                       for the table-update review screen)
js/table.js            The table body: rows, cells, main render, resize handles, cell editor
js/tableHeader.js      The tab bar, column headers and column widths
js/tableMenus.js       The column, cell (right-click Copy) and tab menus
js/chatPanel.js         The floating chat panel(s) - up to 2 at once, docked left or right
js/reviewModal.js       The review/approve screen shown before a chat's findings
                       are written to the table
js/modals.js           Add-opportunity, new-chat (with a row picker), edit-links,
                       delete confirmation, API key modal
js/utils.js            Small shared helpers
manifest.json          PWA manifest (lets it be installed to the home screen)
icons/                 PWA icons
```

## Data model

- A **row** is one job opportunity: `company`, `role` and `link` are fixed
  fields (always shown, sticky in the table, in every tab); everything else
  lives in a `fields` object keyed by the column's key, matching whatever
  columns you've defined in Settings. Rows are the only thing stored in
  IndexedDB.
- A **group** (shown as a tab above the table) is just a named bucket of up
  to 7 columns, so you can split a long list of columns (e.g. "Application
  process" / "About the role" / "About the company") without multiplying
  rows or duplicating data - it's a display grouping, not a separate table.
  Every column belongs to exactly one group. "Update table from this chat"
  still considers every column, across every tab, regardless of which one is
  currently open.
- A **chat** only exists in memory (`state.chats` in `js/state.js`) while its
  panel is open: a title, linked row ids (zero, one, or several - e.g. to
  compare roles), and a message history. It is never written to IndexedDB
  and never survives a page reload.

## Why chats aren't saved

Early on, chats were persisted (with a sidebar listing all of them) and could
also carry attached documents for Gemini to read. Both added real complexity
- a growing archive to manage, token cost from re-sending history and
documents on every message - for something the table already does better.
The table is free-text and lets Gemini write comparative notes directly into
a row's own fields ("higher base salary than at the other offer"), so a
multi-row comparison chat still ends up fully captured once you apply it.

Practical consequences:

- **Paste text, don't attach files.** There's no document-attachment feature
  anymore. Copy the text of a job posting straight into the chat as a
  message.
- **Apply before you close.** A chat panel warns you before closing if it
  still has content that was never applied to the table (same warning if a
  3rd chat bumps one of the two open ones off-screen). Once you apply, that
  chat's content is safe even if you close it or reload the page.
- **Continuing a comparison later still works.** Every chat's first message
  automatically includes the *current table values* of whichever row(s) it's
  linked to (not just their names) - so if you close a comparison chat after
  applying, and open a new one on the same rows next week, Gemini starts
  already caught up, with no old transcript needed.

## The review/approve screen

"Update table from this chat" never writes directly. It asks Gemini to
propose values, then opens a review screen:

- Only fields with a genuinely new or changed value are shown (not all of
  your columns) - each as an editable text box, prefilled with the proposed
  value. Nothing is written until you press **Apply**; **Cancel** discards
  the whole proposal.
- If the conversation surfaces something that doesn't fit any current
  column, Gemini can suggest a **new column** - but only for a recurring,
  structured attribute (not a one-off detail), and rarely. Each suggestion
  offers three choices, nothing preselected: create it as a new column (pick
  its tab, editable label/value), fold it into an existing column instead
  (Gemini proposes which one and how to phrase it, both editable), or skip
  it entirely. A new column is blocked from being created into a tab that's
  already at 7/7 until you pick a different tab.

## Things worth knowing about the code

- The Gemini model name is a single constant, `MODEL`, at the top of
  `js/gemini.js`. If Google renames or retires it, that's the only line to
  change.
- Web search in the chat is always on (`tools: [{google_search: {}}]` in the
  streaming request in `gemini.js`).
- Columns are free text. If you want a dropdown-style column (for example a
  fixed set of status values) later, that would live in `js/table.js` (cell
  rendering/editing) while the field itself stays a plain string in
  `js/rowsAndColumns.js`.
- The table's and chat text's direction (left-to-right or right-to-left) is a
  user setting (Settings → Table & text direction), independent from the
  app's own UI strings, which are always in English.
- Migrations below are self-healing (they run once, automatically, the first
  time this version loads in a browser that already has data) - no manual
  steps needed: a `link` value that was still stored under `fields` (from
  before it became a fixed field) is moved onto the row directly; any column
  saved before tabs/groups existed is assigned to the first tab; and the old
  `chats`/`documents` IndexedDB stores (from before chats became ephemeral)
  are dropped on upgrade, along with whatever was in them.