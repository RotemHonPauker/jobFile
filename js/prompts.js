// Every piece of text this app sends to Gemini as an instruction lives here,
// so it is easy to find and tune without hunting through the application
// logic.

// Asks the model to write - or, when `draft` is given, to polish - the
// guidelines for filling ONE column automatically. The later fill request
// (added with the auto-fill run itself) only knows a company and a role, so a
// good guideline says what to look for, in what form, and when to leave it
// empty.
export function buildColumnPromptRequest({ columnName, tabName, draft }) {
  const intro =
    'You are helping set up a job-search tracking table. Each row is one job opportunity. ' +
    'A column can be filled in automatically by an AI that is given ONLY the company name and the role title, ' +
    'and can search the web. You write the guidelines that AI will follow for one column.\n\n' +
    'Column name: ' + columnName + '\n' +
    (tabName ? 'It sits in the tab: ' + tabName + '\n' : '') +
    '\n';
  const task = draft
    ? 'Here is the current draft of the guidelines:\n---\n' + draft + '\n---\n' +
      'Improve it: keep the intent and every concrete requirement the author wrote, make it clearer and more precise, ' +
      'and add anything missing from the points below.\n\n'
    : 'Write the guidelines from scratch, based on the column name.\n\n';
  const rules =
    'Good guidelines say: what exactly to look for, what form the answer should take (a short phrase, a number, a list, ' +
    'a date) and how long it may be, and that the cell must be left empty when no reliable information is found - ' +
    'never guessed. They never ask to open a link, because no link is given.\n' +
    'Keep it short: two to five sentences. Write in the same language as the draft or the column name. ' +
    'Reply with the guidelines text only - no title, no quotation marks, no explanation.';
  return intro + task + rules;
}

// The auto-fill request for ONE row. The model gets only the company and the
// role (never a link) and the guidelines of every switched-on column.
// columns: [{ key, label, prompt }].
export function buildAutoFillPrompt({ company, role, columns }) {
  const list = columns
    .map((c) => '- key "' + c.key + '" (column "' + c.label + '"): ' + c.prompt.replace(/\s+/g, ' ').trim())
    .join('\n');
  return (
    'You fill in one row of a job-search tracking table. All you know about the row is the company and the role:\n' +
    'Company: ' + company + '\n' +
    'Role: ' + role + '\n\n' +
    'Search the web for the information, and fill in each column below, following that column\'s own guidelines:\n' +
    list + '\n\n' +
    'Rules:\n' +
    '- Only write what you found in reliable sources. When you are not sure, or cannot find it, or the company name could ' +
    'mean several different companies, use an empty string for that column. Never guess or invent.\n' +
    '- Never open or follow links; work from search results only.\n' +
    '- Keep each value short, in plain text.\n\n' +
    'Reply with one JSON object and nothing else, in the shape {"values": {"<key>": "<text>"}}, ' +
    'with every key listed above (an empty string where there is nothing reliable).'
  );
}