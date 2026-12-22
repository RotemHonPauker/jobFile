# Tamiza: Your Job Search, Minus the Noise

**One table for every opportunity. Gemini does the research, and shapes your resume to fit.**

Fifteen tabs open, a spreadsheet you stopped trusting, and the same questions about every company: what do they actually make, who are their customers, how big are they, is there an office near me? Then a posting that needs a resume tweaked for it, and a day later you can't remember which version went where.

Tamiza turns that into one calm table. Add a company and a role, press one button, and Gemini searches the web and fills in the columns you chose, following guidelines you wrote once. Paste a job posting and it tidies it into a clean, uniform layout. Then it rates how well you fit, tells you what to emphasize, and gently adjusts your resume for that job, showing you only the words that changed, so you can update your own formatted file in a minute. Nothing is overwritten behind your back, and nothing ever leaves your browser except the questions sent to Gemini with your own key.

---

## Contents

- [🚀 Install](#-install)
  - [1. Open the app](#1-open-the-app)
  - [2. Add a Gemini key (optional)](#2-add-a-gemini-key-optional)
- [🔑 Keys, and what actually protects your data](#-keys-and-what-actually-protects-your-data)
- [💾 Backup](#-backup)
- [🔧 How it works](#-how-it-works)
  - [📋 The table and its tabs](#-the-table-and-its-tabs)
  - [✨ Auto-fill](#-auto-fill)
  - [📄 Job postings](#-job-postings)
  - [🧑‍💼 My resume and tailoring](#-my-resume-and-tailoring)
  - [📎 Copy a row](#-copy-a-row)
- [🧱 Stack](#-stack)

---

## 🚀 Install

Takes under a minute: just open a link. A Gemini key is optional and can be added later.

### 1. Open the app

- Open **[rotemhonpauker.github.io/jobFile](https://rotemhonpauker.github.io/jobFile/)** on your laptop or desktop, with the browser window at least 1024px wide. Tamiza isn't built for phones yet.
- The table works right away, with no key and no sign-in.
- Repeat once per new computer. Nothing carries over between devices on its own, except what you move yourself with **Backup** (below).

### 2. Add a Gemini key (optional)

- Gemini powers auto-fill, resume reading, job posting cleanup and resume tailoring. The rest of the app doesn't need it.
- The first time you press one of those features, Tamiza explains what's missing and shows the steps. In short: **aistudio.google.com** → **Create API key**, then paste it. A free key is enough.
- You can also add or change it any time with the cloud button (**Connections**) next to the settings button.

## 🔑 Keys, and what actually protects your data

Your Gemini API key and everything you enter (rows, columns, resume, job postings) live only in this browser's storage: never in the repo, never on a server of mine or anyone else's. There's no account and no login. The only thing that leaves your computer is the text of a request to Google's Gemini, sent straight from the browser with your own key, when you press a button that asks for it. The browser's own storage isolation keeps the rest private, the same way it protects any website's data from every other site.

## 💾 Backup

**Export** (in Settings) downloads the whole table as an Excel file, one sheet per tab. **Import** reads one back in. Importing replaces everything currently in the table, so use it on a fresh browser or when you mean to start over.

**Cloud backup (Google Sheets).** Optional, and for the table only. Paste your own Google OAuth client ID in **Connections**, the cloud button next to Settings (the steps are in the same window), and Tamiza backs up to a sheet called "Tamiza backup" in your own Google Drive: one worksheet per tab, readable like the Excel file, plus a small technical worksheet that makes a restore exact. Turn on automatic backup and every change is saved shortly after you make it. Google's sign-in lasts about an hour, and when it ends a small chip at the top says "Backup paused - click to reconnect"; one click catches up. **Restore** brings the table back from the sheet, including any cells you edited there. The only permission requested is access to the files the app itself created.

The Excel file holds the table itself: rows, columns and tabs. Your resume, job postings, tailored versions and API key stay in this browser, so keep a copy of your resume somewhere safe.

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

---

## 🧱 Stack

| Piece       | Technology                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| AI          | Google Gemini (`gemini-3.6-flash`), with Google Search grounding for the research, called straight from the browser |
| Storage     | IndexedDB for the rows, localStorage for columns, tabs, resume, settings and your key: all on this device only      |
| Hosting     | Any static file host (GitHub Pages, Netlify, or your own computer): plain HTML/CSS/JS, no build step, no server     |
| App install | PWA (manifest + service worker)                                                                                     |
