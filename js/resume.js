// Everything about the resume and the job postings, in three parts:
//   1. The "My resume" window (button in the tabs row): the resume kept as
//      plain text, and which columns guide tailoring.
//   2. The job-posting window of one opportunity (left half): paste a posting,
//      "Organize" it with Gemini. Stored on the row as row.posting.
//   3. Resume tailoring (right half of the same window): Gemini adjusts the
//      resume gently for the posting and the changes are shown word by word.
//      Stored on the row as row.tailoring.

import { putRow } from './db.js';
import { state } from './state.js';
import { saveResume } from './storage.js';
import { generateText, readFileAsText } from './gemini.js';
import { RESUME_EXTRACT_PROMPT, buildPostingPrompt, buildTailorPrompt } from './prompts.js';
import { askConfirm } from './modals.js';
import { h, fmtErr, rowLabel, showToast } from './utils.js';
import { renderTableOnly } from './app.js';
import { setColumnAutoFill } from './rowsAndColumns.js';

const SAVE_DELAY_MS = 400;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function el(id) {
  return document.getElementById(id);
}

// ============ 1. My resume window ============

// The "My resume" window: the resume kept as plain text, which later
// features (tailoring, auto-fill columns that use it) work from.
//
// A PDF is sent to Gemini, which returns its text (see RESUME_EXTRACT_PROMPT);
// a .txt/.md file is read as it is. Either way the text lands in an editable
// box, so a misread line can be fixed by hand, and whatever is in the box is
// what gets saved. The resume only ever changes by an upload or an edit here.

function setResumeStatus(text, isError) {
  const s = el('resumeStatus');
  s.textContent = text;
  s.classList.toggle('error', !!isError);
}

function describeSaved() {
  const r = state.resume;
  if (!r.text.trim()) return 'No resume saved.';
  const when = r.updatedAt ? new Date(r.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return 'Saved' + (r.fileName ? ' from ' + r.fileName : '') + ' · ' + r.text.length.toLocaleString() + ' characters' + (when ? ' · updated ' + when : '');
}

function persist(text, fileName) {
  state.resume = {
    text,
    fileName: fileName === undefined ? state.resume.fileName : fileName,
    updatedAt: Date.now(),
  };
  saveResume(state.resume);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function handleFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isText = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);
  if (!isPdf && !isText) {
    setResumeStatus('Upload a PDF or a text file - or paste the text below.', true);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    setResumeStatus('That file is too large (over 10 MB).', true);
    return;
  }
  if (state.resume.text.trim()) {
    const ok = await askConfirm('Replace resume', 'Replace the saved resume with "' + file.name + '"?', 'The current text, including any edits you made, will be overwritten.', 'Replace');
    if (!ok) return;
  }
  const uploadBtn = el('resumeUploadBtn');
  uploadBtn.disabled = true;
  try {
    let text;
    if (isText) {
      text = (await file.text()).trim();
    } else {
      if (!state.apiKey) {
        setResumeStatus('Add your Gemini API key first - it is what reads the PDF.', true);
        return;
      }
      setResumeStatus('Reading the PDF…');
      text = await readFileAsText(state.apiKey, RESUME_EXTRACT_PROMPT, 'application/pdf', await fileToBase64(file));
    }
    if (!text) {
      setResumeStatus('No text could be read from that file. Paste the text below instead.', true);
      return;
    }
    persist(text, file.name);
    el('resumeText').value = text;
    setResumeStatus(describeSaved() + ' - check the text below.');
  } catch (err) {
    setResumeStatus(fmtErr(err), true);
  } finally {
    uploadBtn.disabled = false;
  }
}

// The columns whose text guides resume tailoring. Only the chosen ones show
// as chips; "Choose columns" unfolds the full checkbox list. Rebuilt whenever
// the window opens, since columns come and go.
function refreshTailorGuide() {
  const chips = el('tailorGuideChips');
  chips.innerHTML = '';
  const chosen = state.columns.filter((c) => c.guidesTailoring);
  if (chosen.length === 0) chips.appendChild(h('span', { class: 'tailorGuideNone', text: 'No columns chosen' }));
  chosen.forEach((c) => chips.appendChild(h('span', { class: 'tailorGuideChip', text: c.label })));

  const box = el('tailorGuideList');
  box.innerHTML = '';
  if (state.columns.length === 0) {
    box.appendChild(h('div', { class: 'settingsHint', text: 'No columns yet.' }));
    return;
  }
  for (const col of state.columns) {
    const lab = h('label', { class: 'tailorGuideItem' });
    const cb = h('input', { type: 'checkbox' });
    cb.checked = !!col.guidesTailoring;
    cb.addEventListener('change', () => {
      setColumnAutoFill(col.key, { guidesTailoring: cb.checked });
      refreshTailorGuide();
    });
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(col.label));
    box.appendChild(lab);
  }
}

// Opens the "My resume" window (the button in the tabs row).
export function openResume() {
  refreshTailorGuide();
  el('tailorGuideList').style.display = 'none';
  el('tailorGuideToggle').textContent = 'Choose columns';
  el('resumeModal').classList.add('open');
}

export function initResumeSettings() {
  el('resumeClose').addEventListener('click', () => el('resumeModal').classList.remove('open'));
  el('tailorGuideToggle').addEventListener('click', () => {
    const list = el('tailorGuideList');
    const open = list.style.display === 'none';
    list.style.display = open ? '' : 'none';
    el('tailorGuideToggle').textContent = open ? 'Hide list' : 'Choose columns';
  });
  const area = el('resumeText');
  area.value = state.resume.text;
  setResumeStatus(describeSaved());

  el('resumeUploadBtn').addEventListener('click', () => el('resumeFileInput').click());
  el('resumeFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // so picking the same file again still fires 'change'
    if (file) await handleFile(file);
  });

  let timer = null;
  area.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // A hand-typed or pasted text is no longer "from" a file.
      persist(area.value, state.resume.fileName && area.value.trim() ? undefined : '');
      setResumeStatus(describeSaved());
    }, SAVE_DELAY_MS);
  });

  el('resumeClearBtn').addEventListener('click', async () => {
    if (!state.resume.text.trim()) return;
    const ok = await askConfirm('Clear resume', 'Remove the saved resume?', "This can't be undone.", 'Clear');
    if (!ok) return;
    state.resume = { text: '', fileName: '', updatedAt: 0 };
    saveResume(state.resume);
    area.value = '';
    setResumeStatus(describeSaved());
  });
}

// ============ 2. Job posting window ============

// The job posting of one opportunity: a long text, so it is not a table
// column. The person pastes it into the left half of a window opened from the
// row's button; "Organize" has Gemini put it into one fixed layout (see
// buildPostingPrompt). The right half is the resume tailoring pane (part 3).
// It is stored on the row (row.posting = { text, updatedAt }) and, like every
// row field, lives in IndexedDB.

let currentRowId = null;
let undoText = null; // the text from before the last "Organize", until the window closes
let saveTimer = null;

function currentRow() {
  return state.rows.find((r) => r.id === currentRowId);
}

function setPostingStatus(text, isError) {
  const s = el('postingStatus');
  s.textContent = text;
  s.classList.toggle('error', !!isError);
}

export function hasPosting(row) {
  return !!(row && row.posting && row.posting.text && row.posting.text.trim());
}

function syncButtons() {
  const has = el('postingText').value.trim().length > 0;
  el('postingOrganizeBtn').disabled = !has;
  el('postingClearBtn').disabled = !has;
  el('postingUndoBtn').style.display = undoText === null ? 'none' : '';
}

async function saveNow() {
  clearTimeout(saveTimer);
  const row = currentRow();
  if (!row) return;
  const text = el('postingText').value.trim();
  if (text) {
    // Only a real change of text counts as a new version of the posting.
    if (!row.posting || row.posting.text !== text) row.posting = { text, updatedAt: Date.now() };
  } else {
    delete row.posting;
    delete row.tailoring; // it was made for this posting
  }
  await putRow(row);
  renderTailorPane(row); // its notes depend on the posting text
}

export function openPosting(row) {
  currentRowId = row.id;
  undoText = null;
  el('postingTitle').textContent = 'Job posting — ' + rowLabel(row);
  el('postingText').value = hasPosting(row) ? row.posting.text : '';
  setPostingStatus(hasPosting(row) ? 'Saved. Paste a new posting over it to replace it.' : 'Paste the job posting here, then press Organize.');
  syncButtons();
  renderTailorPane(row);
  el('postingModal').classList.add('open');
  el('postingText').focus();
}

async function closePosting() {
  await saveNow();
  el('postingModal').classList.remove('open');
  currentRowId = null;
  renderTableOnly(); // the row's button shows its dots when a posting / tailoring is saved
}

export function initPosting() {
  initTailor(saveNow);
  const area = el('postingText');
  area.addEventListener('input', () => {
    undoText = null; // typing settles the choice
    syncButtons();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
  });

  el('postingOrganizeBtn').addEventListener('click', async () => {
    const raw = area.value.trim();
    if (!raw) return;
    if (!state.apiKey) {
      setPostingStatus('Add your Gemini API key in Settings first.', true);
      return;
    }
    const btn = el('postingOrganizeBtn');
    btn.disabled = true;
    setPostingStatus('Organizing…');
    try {
      const text = await generateText(state.apiKey, buildPostingPrompt(raw));
      if (!text) {
        setPostingStatus('Gemini returned nothing - try again.', true);
        return;
      }
      undoText = area.value;
      area.value = text;
      await saveNow();
      setPostingStatus('Organized and saved. Check it against the original - Undo brings the pasted text back.');
    } catch (err) {
      setPostingStatus(fmtErr(err), true);
    } finally {
      syncButtons();
    }
  });

  el('postingUndoBtn').addEventListener('click', async () => {
    if (undoText === null) return;
    area.value = undoText;
    undoText = null;
    await saveNow();
    setPostingStatus('Back to the pasted text.');
    syncButtons();
  });

  el('postingClearBtn').addEventListener('click', async () => {
    area.value = '';
    undoText = null;
    await saveNow();
    setPostingStatus('Posting removed.');
    syncButtons();
  });

  el('postingClose').addEventListener('click', closePosting);
}

// ============ 3. Resume tailoring ============

// Resume tailoring for one opportunity. Gemini gets the person's resume, the
// row's job posting and any notes from columns marked "Guides resume
// tailoring", and returns the WHOLE resume text, gently adjusted. This code
// then compares that text with the current resume, word by word, and shows
// only the differences (removed words struck through, added words
// highlighted) so the person can make the same edits by hand in her own
// formatted file. It all happens in the right-hand half of the job-posting
// window: a "Tailor resume" button until a result exists, then the
// comparison. The result is kept on the row (row.tailoring) so reopening it
// costs nothing; if the resume changes later it is flagged.

// The LCS table is (n+1)*(m+1) cells; past this the comparison falls back to
// "everything in the changed middle was replaced" instead of freezing the tab.
const MAX_DIFF_CELLS = 30_000_000;

let paneRowId = null; // the row whose pane is showing
let beforeRun = async () => {}; // part 2 saves the posting text first
let running = false;

function findRow(id) {
  return state.rows.find((r) => r.id === id);
}

// ---------- word-level comparison ----------

// Words and line breaks ('\n' tokens). Spacing inside a line is not compared.
function tokenize(text) {
  const out = [];
  String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .forEach((line, i) => {
      if (i > 0) out.push('\n');
      line.split(/\s+/).filter(Boolean).forEach((w) => out.push(w));
    });
  return out;
}

// Returns [{ type: 'eq' | 'del' | 'ins', word }] in reading order. Inside each
// changed stretch all removals come first, then all additions.
export function diffWords(oldText, newText) {
  const a = tokenize(oldText);
  const b = tokenize(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ type: 'eq', word: a[i] });

  const n = midA.length;
  const m = midB.length;
  if (n * m > MAX_DIFF_CELLS) {
    midA.forEach((w) => ops.push({ type: 'del', word: w }));
    midB.forEach((w) => ops.push({ type: 'ins', word: w }));
  } else {
    const w = m + 1;
    const table = new Uint16Array((n + 1) * w); // suffix LCS lengths
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * w + j] = midA[i] === midB[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    let dels = [];
    let inss = [];
    const flush = () => {
      dels.forEach((x) => ops.push({ type: 'del', word: x }));
      inss.forEach((x) => ops.push({ type: 'ins', word: x }));
      dels = [];
      inss = [];
    };
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        flush();
        ops.push({ type: 'eq', word: midA[i] });
        i++;
        j++;
      } else if (j < m && (i === n || table[i * w + j + 1] >= table[(i + 1) * w + j])) {
        inss.push(midB[j++]);
      } else {
        dels.push(midA[i++]);
      }
    }
    flush();
  }
  for (let i = endA; i < a.length; i++) ops.push({ type: 'eq', word: a[i] });
  return ops;
}

// Builds the comparison view: one block per line of the new text, with
// struck-through removals and highlighted additions. Returns the number of
// changed stretches.
function renderDiff(container, oldText, newText) {
  container.innerHTML = '';
  const ops = diffWords(oldText, newText);
  let line = null;
  let run = null; // { type, words }
  let changes = 0;
  let prevType = 'eq';

  const newLine = () => {
    line = h('div', { class: 'tailorLine', dir: 'auto' });
    container.appendChild(line);
  };
  const flushRun = () => {
    if (!run) return;
    if (!line) newLine();
    if (line.childNodes.length) line.appendChild(document.createTextNode(' '));
    const tag = run.type === 'del' ? 'del' : run.type === 'ins' ? 'ins' : 'span';
    line.appendChild(h(tag, { class: 'tailorSeg ' + run.type, text: run.words.join(' ') }));
    run = null;
  };
  const endLine = () => {
    flushRun();
    if (line && !line.childNodes.length) line.classList.add('blank');
    line = null;
  };

  newLine();
  for (const op of ops) {
    if (op.type !== 'eq' && prevType === 'eq') changes++;
    prevType = op.type;
    if (op.word === '\n') {
      if (op.type === 'del') continue; // a removed line break just joins the lines
      endLine();
      newLine();
      continue;
    }
    if (run && run.type !== op.type) flushRun();
    if (!run) run = { type: op.type, words: [] };
    run.words.push(op.word);
  }
  endLine();
  return changes;
}

// ---------- the pane ----------

function setTailorStatus(text, isError) {
  const s = el('tailorStatus');
  s.textContent = text;
  s.classList.toggle('error', !!isError);
}

// Numbers in the new text that the resume doesn't contain: the one kind of
// invention that is easy to catch in code.
function unknownNumbers(resumeText, newText) {
  const known = new Set(resumeText.match(/\d[\d.,%]*/g) || []);
  const extra = (newText.match(/\d[\d.,%]*/g) || []).filter((x) => !known.has(x));
  return Array.from(new Set(extra));
}

export function hasTailoring(row) {
  return !!(row && row.tailoring && row.tailoring.text);
}

// "Guided by: ..." above the pane: which columns feed the tailoring (chosen in
// the My resume window), with a note on those that are empty in this row, since an empty
// cell sends nothing.
function renderGuideLine(row) {
  const line = el('tailorGuideLine');
  line.innerHTML = '';
  const cols = state.columns.filter((c) => c.guidesTailoring);
  line.appendChild(document.createTextNode('Guided by: '));
  if (cols.length === 0) line.appendChild(h('span', { class: 'tailorGuideNone', text: 'no columns' }));
  cols.forEach((c) => {
    const filled = !!((row && row.fields && row.fields[c.key]) || '').trim();
    line.appendChild(h('span', { class: 'tailorGuideChip' + (filled ? '' : ' empty'), text: c.label + (filled ? '' : ' (empty here)') }));
  });
  const link = h('button', { class: 'tailorGuideLink', type: 'button', text: 'Change columns' });
  link.addEventListener('click', async () => {
    await beforeRun(); // saves the posting text, same as closing the window
    el('postingModal').classList.remove('open');
    renderTableOnly();
    openResume();
  });
  line.appendChild(link);
}

// Draws the right-hand half for this row: the call-to-action when nothing is
// tailored yet, otherwise the comparison with its notes and buttons.
function renderTailorPane(row) {
  paneRowId = row ? row.id : null;
  renderGuideLine(row);
  const body = el('tailorBody');
  const notesBox = el('tailorNotes');
  const tools = el('tailorTools');
  const has = hasTailoring(row);
  tools.style.display = has ? '' : 'none';
  el('tailorRedoBtn').disabled = running;

  if (!has) {
    body.innerHTML = '';
    body.classList.add('empty');
    const btn = h('button', { class: 'btn btn-primary tailorStartBtn', type: 'button', text: 'Tailor resume' });
    btn.disabled = running;
    btn.addEventListener('click', () => runTailoring(row));
    body.appendChild(btn);
    body.appendChild(h('div', { class: 'tailorHint', text: 'Gemini adjusts your resume gently for this posting. You will see only what changed.' }));
    notesBox.style.display = 'none';
    if (!running) setTailorStatus('');
    return;
  }

  body.classList.remove('empty');
  const t = row.tailoring;
  const changes = renderDiff(body, state.resume.text, t.text);
  const notes = [];
  if (t.resumeStamp !== state.resume.updatedAt) {
    notes.push('Your resume changed after this was made. The comparison is against your current resume; press Redo to tailor again.');
  }
  if (row.posting && row.posting.updatedAt !== t.postingStamp) {
    notes.push('The job posting changed after this was made.');
  }
  const odd = unknownNumbers(state.resume.text, t.text);
  if (odd.length) notes.push('Check these numbers - they are not in your resume: ' + odd.slice(0, 8).join(', ') + '.');
  notesBox.textContent = notes.join(' ');
  notesBox.style.display = notes.length ? '' : 'none';
  if (!running) {
    setTailorStatus(
      changes === 0
        ? 'No changes - Gemini found nothing worth adjusting for this posting.'
        : changes + ' change' + (changes === 1 ? '' : 's') + '. Removed words are struck through, added words are highlighted.'
    );
  }
}

// Asks Gemini, saves the result on the row and shows the comparison.
async function runTailoring(row) {
  if (running) return;
  await beforeRun(); // the posting text on screen is the one to use
  if (!state.apiKey) {
    setTailorStatus('Add your Gemini API key in Settings first.', true);
    return;
  }
  const resume = state.resume.text.trim();
  if (!resume) {
    setTailorStatus('Add your resume first (the resume button next to ⚙).', true);
    return;
  }
  const posting = row.posting && row.posting.text ? row.posting.text.trim() : '';
  if (!posting) {
    setTailorStatus('Paste the job posting on the left first.', true);
    return;
  }
  const notes = state.columns
    .filter((c) => c.guidesTailoring)
    .map((c) => ({ label: c.label, value: ((row.fields && row.fields[c.key]) || '').trim() }))
    .filter((n) => n.value);

  running = true;
  renderTailorPane(row);
  setTailorStatus('Tailoring - this can take a minute…');
  try {
    const text = await generateText(state.apiKey, buildTailorPrompt({ resume, posting, notes, company: row.company, role: row.role }));
    if (!text || !text.trim()) {
      running = false;
      renderTailorPane(row);
      setTailorStatus('Gemini returned nothing - try again.', true);
      return;
    }
    const live = findRow(row.id);
    if (!live) return;
    live.tailoring = {
      text: text.trim(),
      resumeStamp: state.resume.updatedAt,
      postingStamp: live.posting ? live.posting.updatedAt : 0,
      createdAt: Date.now(),
    };
    await putRow(live);
    running = false;
    if (paneRowId === live.id) renderTailorPane(live);
  } catch (err) {
    running = false;
    renderTailorPane(row);
    setTailorStatus(fmtErr(err), true);
  } finally {
    running = false;
  }
}

// saveBeforeRun: async function that stores the posting text currently typed.
function initTailor(saveBeforeRun) {
  beforeRun = saveBeforeRun;

  el('tailorCopyBtn').addEventListener('click', async () => {
    const row = findRow(paneRowId);
    if (!hasTailoring(row)) return;
    try {
      await navigator.clipboard.writeText(row.tailoring.text);
      showToast('Tailored resume text copied.');
    } catch {
      showToast('Could not copy - select the text in the comparison instead.');
    }
  });

  el('tailorRedoBtn').addEventListener('click', () => {
    const row = findRow(paneRowId);
    if (row) runTailoring(row);
  });
}