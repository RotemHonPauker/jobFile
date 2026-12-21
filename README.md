# Tamiza

A personal job-search tracker: a table of opportunities with columns you define
yourself, organized into tabs so a wide table stays readable. Everything is
stored locally in your browser.

## How it works

- **No server, no login.** This is a static site. The table (rows, columns,
  tabs) is the only thing stored - in this browser's IndexedDB/localStorage,
  on this device only. There is no sync between devices.
- **BYOK (Bring Your Own Key).** Gemini is called directly from the browser,
  using your own API key. The key is stored in this browser's localStorage
  only, never passed through any server of mine or yours.
- Get a free key at [Google AI Studio](https://aistudio.google.com/apikey).
- **Copy a row.** The copy button in each row puts the whole opportunity on the
  clipboard as plain text (column name, a colon, then the value), ready to
  paste into an outside chat.

## Auto-fill

Each row has an auto-fill button (the sparkles, left of the row). It asks
Gemini - using web search, knowing only the company and the role, never the
link - to fill the columns switched on in the auto-fill settings (the sparkles
button above the table), following each column's own guidelines. One row at a
time: while one runs, every button is disabled. Empty cells are filled and get
a small dot until you click or edit them; cells that already have a value are
never overwritten - the answer waits as a suggestion (amber cell) that you
accept, keep or edit. Suggestions and dots are stored on the row and survive a
reload.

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
index.html            Entry point - all static markup
css/base.css          Design tokens (light/dark), resets, the top bar, buttons
css/table.css         The table body: layout, rows, cells, the inline cell editor, resize handles
css/tableHeader.css   The tab bar and column headers
css/tableMenus.css    The column / cell / tab menus
css/modals.css        Every modal overlay (settings, import mapping, confirm, API key)
css/autoFill.css      Auto-fill: settings window, row button, marked cells, suggestion popup, toast
js/app.js             Start-up and wiring: boot, sorting, rendering, settings, Excel import/export
js/state.js           The shared in-memory state object
js/rowsAndColumns.js  Rows (add, edit, star, hide, move, copy) and columns / tabs
js/db.js              IndexedDB - rows (opportunities)
js/storage.js         localStorage - API key, column schema, tab/group schema, text direction
js/gemini.js          Gemini API calls
js/prompts.js         Every instruction text sent to Gemini
js/autoFill.js        Auto-fill: settings window, running it for a row, suggestion popup
js/resume.js          Resume and job postings: the "My resume" window, the per-row posting window, resume tailoring
js/table.js           The table body: rows, cells, main render, resize handles, cell editor
js/tableHeader.js     The tab bar, column headers and column widths
js/tableMenus.js      The column, cell (right-click Copy) and tab menus
js/exportImport.js    Excel export / import
js/modals.js          Delete confirmation, API key modal
js/utils.js           Small shared helpers
manifest.json         PWA manifest (lets it be installed to the home screen)
icons/                PWA icons
```

## Data model

- A **row** is one job opportunity: `company` and `role` are fixed fields
  (always shown, sticky in the table, in every tab); everything else lives in
  a `fields` object keyed by the column's key. Rows are the only thing stored
  in IndexedDB. (Older rows may still carry a `link` value from when the link
  was a fixed field; it is kept in the database but no longer shown - add a
  "link" column and paste the values in.)
- A **group** (shown as a tab above the table) is just a named bucket of up
  to 7 columns, so you can split a long list of columns (e.g. "Application
  process" / "About the role" / "About the company") without multiplying
  rows or duplicating data - it's a display grouping, not a separate table.
  Every column belongs to exactly one group.
- A column has a **type**: text, date, number (both sort as what they are) or
  link (shows an "open link" icon beside cells that hold a URL).

## Things worth knowing about the code

- The Gemini model name is a single constant, `MODEL`, at the top of
  `js/gemini.js`. If Google renames or retires it, that's the only line to
  change.
- The table's text direction (left-to-right or right-to-left) is a user
  setting (Settings → Table & text direction), independent from the app's own
  UI strings, which are always in English.
- Every row is at least 60px tall (`MIN_ROW_HEIGHT` in `js/storage.js`) - that is
  what the two lines of action buttons in its last cell need.
- Migrations are self-healing (they run once, automatically, the first time
  this version loads in a browser that already has data): any column saved
  before tabs/groups existed is assigned to the first tab, and the old
  `chats`/`documents` IndexedDB stores are dropped on upgrade, along with
  whatever was in them.