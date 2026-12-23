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

// The auto-fill request for ONE row. Besides the company and the role (never
// a link), the model may get the job posting and the person's resume - but
// only when at least one switched-on column is marked as using them, so the
// long texts are not paid for otherwise. columns: [{ key, label, prompt,
// uses: ['job posting' | 'resume', ...], language: 'Hebrew' | '' }]; posting/resume: text or ''.
export function buildAutoFillPrompt({ company, role, columns, posting, resume }) {
  const list = columns
    .map((c) => {
      const uses = c.uses && c.uses.length ? ' [use the ' + c.uses.join(' and the ') + ' below for this column]' : '';
      const lang = c.language ? ' [write the answer in ' + c.language + ']' : '';
      return '- key "' + c.key + '" (column "' + c.label + '")' + uses + lang + ': ' + c.prompt.replace(/\s+/g, ' ').trim();
    })
    .join('\n');
  const materials =
    (posting ? '\n--- Job posting ---\n' + posting + '\n--- end of job posting ---\n' : '') +
    (resume ? '\n--- The candidate\'s resume ---\n' + resume + '\n--- end of resume ---\n' : '');
  return (
    'You fill in one row of a job-search tracking table. The row is about this opportunity:\n' +
    'Company: ' + company + '\n' +
    'Role: ' + role + '\n' +
    materials + '\n' +
    'Fill in each column below, following that column\'s own guidelines. You may search the web:\n' +
    list + '\n\n' +
    'Rules:\n' +
    '- Only write what you found in reliable sources, or what the text above says. When you are not sure, or cannot find it, ' +
    'or the company name could mean several different companies, use an empty string for that column. Never guess or invent.\n' +
    '- Anything you say about the candidate must come from the resume text above. Never credit the candidate with ' +
    'experience, skills or achievements that are not written there.\n' +
    '- Never open or follow links; work from search results and the text above only.\n' +
    '- Write each value in the language named for its column. For a column with no language named, write in the language of that column\'s own guidelines.\n' +
    '- Keep each value short, in plain text.\n\n' +
    'Reply with one JSON object and nothing else, in the shape {"values": {"<key>": "<text>"}}, ' +
    'with every key listed above (an empty string where there is nothing reliable).'
  );
}

// Asks the model to read an uploaded resume file (PDF) and give back its text,
// nothing else. Used once at upload; the text is then kept and edited as plain
// text, so layout is dropped on purpose.
export const RESUME_EXTRACT_PROMPT =
  'Extract the full text of this resume as plain text. Keep every word, number and date exactly as written, ' +
  'in the original language and the original order. Keep section headings on their own lines and write list items ' +
  'as lines starting with "- ". Drop only page numbers, repeated headers and footers, and purely decorative characters. ' +
  'Do not summarize, translate, correct, reorder or add anything. Reply with the resume text only, with no commentary.\n\n';

// Asks for a gently tailored version of the resume for one posting. The whole
// text comes back (the app compares it with the original in code), so the
// rules are about staying truthful and keeping the structure. notes: [{label,
// value}] from columns marked as guiding the tailoring.
export function buildTailorPrompt({ resume, posting, notes, company, role }) {
  const guide = notes && notes.length ? '\nNotes on what to emphasize for this job:\n' + notes.map((n) => '- ' + n.label + ': ' + n.value.replace(/\s+/g, ' ')).join('\n') + '\n' : '';
  return (
    'You help a candidate adjust her resume gently for one specific job (' + (role || 'role') + ' at ' + (company || 'a company') + '). ' +
    'She will copy your changes by hand into her own formatted file, so keep the changes few and easy to spot.\n\n' +
    'Rules:\n' +
    '- Use ONLY facts that are already in the resume. Never add experience, employers, titles, skills, tools, numbers, dates, ' +
    'education or achievements that are not written there, even if the posting asks for them.\n' +
    '- You may: reword a line so it speaks the posting\'s own terms where that is true of the candidate, move more relevant ' +
    'points higher inside their section, make a relevant achievement more prominent, and trim wording that is irrelevant to this job.\n' +
    '- Keep the same sections, order of sections, job titles, employers, dates and every number exactly as they are.\n' +
    '- Keep the resume\'s language and its plain-text layout (headings on their own lines, list items as lines starting with "- ").\n' +
    '- If nothing needs to change, return the resume unchanged.\n' +
    '- Reply with the full resume text only - no introduction, no comments, no code block.\n' +
    guide + '\n' +
    '--- Job posting ---\n' + posting + '\n--- end of job posting ---\n\n' +
    '--- Resume ---\n' + resume + '\n--- end of resume ---'
  );
}

// Puts a pasted job posting into one fixed layout, so every posting reads the
// same way and later features (fit, tailoring) can rely on it.
export function buildPostingPrompt(raw) {
  return (
    'Below is a job posting, copy-pasted from a web page, so it may contain clutter. ' +
    'Reorganize it into plain text with exactly these sections, in this order, each heading on its own line:\n' +
    'Role summary\nResponsibilities\nRequirements\nNice to have\nAbout the company\nOther details\n\n' +
    'Rules:\n' +
    '- Keep every substantive fact: duties, skills, years of experience, tools, location, work model, salary, ' +
    'hiring process, company description. Put anything that fits no section under "Other details".\n' +
    '- Remove only clutter: navigation text, buttons, repeated lines, cookie and equal-opportunity boilerplate, ' +
    'and unrelated job suggestions.\n' +
    '- Never add, guess or infer anything that is not written in the posting. Leave out a section that has no content.\n' +
    '- Write bullet points as lines starting with "- ", one point each. Keep each point close to the original wording.\n' +
    '- Keep the posting\'s own language; the section headings stay in English.\n' +
    '- Reply with the reorganized text only - no introduction, no comments, no code block.\n\n' +
    'Job posting:\n' + raw
  );
}