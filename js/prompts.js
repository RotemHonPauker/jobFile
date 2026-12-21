// Every piece of text this app sends to Gemini as an instruction (as opposed
// to the user's own chat messages, which are just data) lives here. Keeping
// them in one file makes them easy to find and tune without hunting through
// app.js's application logic.

// Sent with every chat request as the model's standing instruction. The
// whole conversation is re-sent with each message, so every long answer is
// paid for again on every later turn - keeping answers short is the biggest
// lever on cost. Deliberately no fixed answer structure.
export const CHAT_SYSTEM_INSTRUCTION =
  'You are a research assistant for a person who is job hunting. ' +
  'Keep answers short and focused: lead with the answer, skip introductions and recaps, ' +
  'and do not repeat what was already said earlier in the conversation. ' +
  'Prefer a few tight sentences or a short list over long explanations. ' +
  'Give more detail only when the user explicitly asks for it. ' +
  'Never open, fetch or visit links or URLs, and do not look up a page just because a link is mentioned; ' +
  'work only from text the user has pasted into the chat and from general web search.\n' +
  'Reply in the language the user writes in.\n\n';

// Prepended to the very first message of a chat, so the model has the
// relevant table context even though chats carry no history of their own
// across sessions (see README: "Why chats aren't saved"). `rowLines` is an
// array of already-formatted strings, one per linked row (empty/omitted for
// a chat with no linked rows - general research).
export function buildChatContextLine(rowLines) {
  if (rowLines && rowLines.length) {
    return (
      '[Context: this chat is job-search research about the following already-tracked opportunities ' +
      "(their current table values are listed so you're caught up even if this is a fresh chat):\n" +
      rowLines.join('\n') +
      '\n\nSearch the web for up-to-date information when it helps.]\n\n'
    );
  }
  return '[Context: this is general job-search research. Search the web for up-to-date information when it helps.]\n\n';
}

// The "Update table" extraction prompt: asks the model to read the chat
// transcript and propose field updates plus new-column suggestions as JSON.
// fieldList: "key: label" lines for every existing column.
// rowsBlock: one line per linked row with its current field values.
// transcript: the chat's messages rendered as plain text.
export function buildTableUpdatePrompt({ fieldList, rowsBlock, transcript }) {
  return (
    'You are helping update a job-search tracking table from a research conversation.\n' +
    'The table currently has these columns (key: label):\n' + fieldList + '\n\n' +
    'This chat is linked to the following row(s):\n' + rowsBlock + '\n\n' +
    'Conversation transcript:\n---\n' + transcript + '\n---\n\n' +
    'Return a single JSON object of the shape {"rows": {"<rowId>": {"fields": {...}, "newColumnSuggestions": [...]}}}, ' +
    'using exactly the row ids given above as the keys inside "rows".\n' +
    'In "fields": only include a key for a column where the conversation gives genuinely new or updated information ' +
    "for that specific row - omit a column entirely if the conversation doesn't say anything relevant to it for that row. " +
    "Don't invent information that wasn't said in the conversation. If information clearly applies to only one of " +
    'several linked rows, put it only under that row.\n' +
    'In "newColumnSuggestions": only suggest a brand-new column (one that is NOT in the columns list above) for ' +
    'information that is a genuinely recurring, structured, comparable attribute worth tracking across many job ' +
    'opportunities (for example: remote-work policy, interview-process length, equity details) - never for a ' +
    "one-off narrative detail that only matters for this specific conversation. Suggest very few of these, only " +
    'when clearly justified, and when in doubt suggest none at all. Each suggestion must be an object with: ' +
    '"suggestedLabel" (a short column name), "newColumnValue" (the value for this specific row), ' +
    '"bestExistingColumnKey" (the key, from the columns listed above, that this information would reasonably fit ' +
    'into as a fallback - or an empty string if genuinely none of them fit), and "existingColumnPhrasing" (how to ' +
    'phrase this same information to read naturally inside that existing column - an empty string if ' +
    '"bestExistingColumnKey" is an empty string).'
  );
}