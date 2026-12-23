<p align="center">
  <img src="icons/icon-512.png" alt="Tamiza logo" width="110">
</p>

<h1 align="center">Tamiza: Your Job Search, Minus the Noise</h1>

<p align="center"><strong>You find the jobs. Gemini gathers the data that shows which ones deserve your time, then fits your resume to each, so all that's left is to apply.</strong></p>

Fifteen tabs open, a spreadsheet you stopped trusting, and the same questions about every company: what do they actually make, who are their customers, how big are they, is there an office near me? Then a posting that needs a resume tweaked for it, and a day later you can't remember which version went where.

Tamiza turns that into one calm table. Add a company and a role, press one button, and Gemini searches the web and fills in the columns you chose, following guidelines you wrote once. Paste a job posting and it tidies it into a clean, uniform layout. Then it rates how well you fit, tells you what to emphasize, and gently adjusts your resume for that job, showing you only the words that changed, so you can update your own formatted file in a minute. Less searching, more applying.

---

## Contents

- [🚀 Get started](#-get-started)
- [🔑 Gemini key](#-gemini-key)
- [📂 Google Drive](#-google-drive)
- [🔒 Privacy](#-privacy)
- [🔧 How it works](#-how-it-works)
  - [📋 The table and its tabs](#-the-table-and-its-tabs)
  - [✨ Auto-fill](#-auto-fill)
  - [📄 Job postings](#-job-postings)
  - [🧑‍💼 My resume and tailoring](#-my-resume-and-tailoring)
  - [📎 Copy a row](#-copy-a-row)
  - [💾 Saving and backups](#-saving-and-backups)
- [🧱 Stack](#-stack)

---

## 🚀 Get started

Open **[rotemhonpauker.github.io/jobFile](https://rotemhonpauker.github.io/jobFile/)** on a laptop or desktop. That's it: no account, no sign-in, nothing to install. Tamiza is a computer-only app.

## 🔑 Gemini key

Gemini is the heart of Tamiza: it looks up each company and role, reads your resume and tailors it. It runs on your own free key, and creating one takes about 2 minutes.

**How to get one.** Open **aistudio.google.com**, press **Create API key**, and paste it into **Connections**, the cloud button next to the settings button.

**Where it lives.** Only in this browser. It's sent to Google with each Gemini request and nowhere else.

## 📂 Google Drive

Automatic backup. Without it, your data is saved only on this computer and nowhere else, so a cleared browser or a new computer starts empty.

**Setup.** About 10 minutes, once: you create your own free Google sign-in credential and paste it into **Connections**, where a step-by-step guide waits.

**What you get.**

- A sheet called "Tamiza backup" in your own Drive: one worksheet per tab, readable like a normal spreadsheet.
- Every change backed up automatically, shortly after you make it.
- **Restore from backup**, which brings the table back, including any cells you edited in the sheet.

## 🔒 Privacy

There is no Tamiza server and no account. Everything you enter (rows, columns, resume, job postings) and your Gemini key are stored in this browser, on your computer. Other websites can't read them; the browser keeps each site's storage separate. The realistic risk is the computer itself: someone who can open your browser profile, or malware running on your machine, could read what's stored there, so treat it like any other file on your computer.

Two things leave the computer, and only when you use them: the text of a request to Gemini, sent straight from the browser with your key, and the backup copy of your table, sent to your own Google Drive, where your Google account protects it.

---

## 🔧 How it works

### 📋 The table and its tabs

A row is one opportunity: a company and a role, which stay in view whatever tab you're on. Everything else is yours. Create the columns you actually track, as text, dates, numbers or links, and group them into tabs ("Application process", "About the role", "About the company") so a wide table stays readable. Star the rows that matter, hide the ones you're done with, move them up and down with the arrows, and sort by any column. New rows land at the top. Switch the table to right-to-left in Settings for Hebrew.

### ✨ Auto-fill

The same questions, asked about every company, are the part nobody should do by hand. Open the auto-fill settings (the sparkles button above the table), switch on the columns you want filled, and write a short guideline for each ("what the company makes, in one line", "is there an Israel office"). Not sure how to phrase it? One button writes the guideline from the column's name, or polishes your own.

Then press the sparkles on any row. Gemini searches the web, knowing only the company and the role, and fills the empty cells, each marked with a small dot until you've looked at it. A cell that already has your value is never overwritten: the answer waits as a suggestion, tinted amber, and one click shows yours next to it so you can accept, keep yours, or edit. When Gemini isn't sure, it leaves the cell empty rather than guess.

### 📄 Job postings

Each row has a place for the posting itself. Paste it from the page, press **Organize**, and Gemini restructures it into the same layout every time (role summary, responsibilities, requirements, nice to have, about the company), without adding or inventing anything. Not happy with the result? **Undo** brings your pasted text back. A dot on the row's document icon shows which rows have a posting.

### 🧑‍💼 My resume and tailoring

Upload your resume once (a PDF, which Gemini reads into plain text, or a text file, or just paste it) in the **My resume** window, the third button above the table. You can correct the text right there.

From then on two things get easy:

- **Columns that know you.** Mark an auto-fill column as using the job posting, your resume, or both, and it can fill things like "how well do I fit?" and "what should I emphasize?", briefly, in the same press of the button. The posting and resume are only sent for the columns that need them.
- **A resume that fits the job.** In the posting window, press **Tailor resume**. Gemini adjusts the wording and the order of what's already in your resume, using what you chose to emphasize, and never adds experience, skills or numbers you don't have. You see your resume with just the changes marked, removed words struck through and added words highlighted, and you update your own formatted file by hand. It's saved on the row (a green dot shows which rows have one), so you can come back to it, and it tells you if your resume has changed since.

### 📎 Copy a row

The copy button on each row puts the whole opportunity, every column, the posting and all, on the clipboard as plain text, ready to paste into any outside chat for interview prep or a second opinion.

### 💾 Saving and backups

The table saves itself in this browser as you work, so closing the tab loses nothing. Two ways to keep a copy elsewhere:

- **Google Drive**, automatic: see [Google Drive](#-google-drive) above.
- **Excel file**, manual: **Export to Excel** in Settings downloads the table, one sheet per tab, and **Import from Excel** reads one back. Importing replaces everything currently in the table.

Both hold the table itself: rows, columns and tabs. Your resume, job postings, tailored versions and Gemini key stay in this browser, so keep a copy of your resume somewhere safe.

---

## 🧱 Stack

| Piece       | Technology                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| AI          | Google Gemini (`gemini-3.6-flash`), with Google Search grounding for the research, called straight from the browser |
| Storage     | IndexedDB for the rows, localStorage for columns, tabs, resume, settings and your key: all on this device only      |
| Hosting     | Any static file host (GitHub Pages, Netlify, or your own computer): plain HTML/CSS/JS, no build step, no server     |
| App install | PWA (manifest + service worker)                                                                                     |
