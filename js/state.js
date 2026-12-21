// Shared, mutable app state - the one object every other module reads and
// writes. Lives in its own file so the modules that use it don't have to
// import each other just to reach it.
//
// Chats are intentionally NOT persisted anywhere (no IndexedDB store, no
// localStorage) - state.chats only ever holds what's currently open. A chat
// that's closed (or a page that's reloaded) loses whatever wasn't already
// written to the table via "Update table from this chat". That's by design:
// the table is the one durable record, not the conversation.

import { DEFAULT_COLUMNS, DEFAULT_GROUPS } from './storage.js';
import { renderPanelsLayer } from './chatPanel.js';

// Only one chat open at a time: opening a new one replaces whatever was
// open (see openPanel below), rather than stacking several side by side.
export const MAX_OPEN_PANELS = 1;

export const state = {
  rows: [],
  chats: [], // in-memory only - see note above
  columns: DEFAULT_COLUMNS.slice(),
  groups: DEFAULT_GROUPS.slice(), // tabs the columns are organized into
  activeGroup: DEFAULT_GROUPS[0].id,
  openChatIds: [], // at most 1 entry (MAX_OPEN_PANELS) - kept as an array for renderPanelsLayer's sake
  apiKey: '',
  direction: 'ltr',
  panelSide: 'right',
  panelWidth: 340, // width of the chat-panel column; dragged via #panelResizeHandle
  fixedColWidths: { star: 36, company: 150, role: 160, link: 170 },
  // One sort for the whole table (see sortedRows below), independent of the
  // active tab - { key: null, dir: 'asc' } means "unsorted" (insertion
  // order). key is a dynamic column's key, or '__company__'/'__role__'/
  // '__link__' for a fixed field.
  sort: { key: null, dir: 'asc' },
  // Opportunities checked in the table, waiting for "New chat" to be
  // clicked - in-memory only (see pendingStreams below), reset on reload
  // and cleared again the moment a chat is actually started.
  selectedChatRowIds: new Set(),
};
export const pendingStreams = {}; // chatId -> true while a send is in flight

export function rowsById() {
  const map = {};
  state.rows.forEach((r) => (map[r.id] = r));
  return map;
}