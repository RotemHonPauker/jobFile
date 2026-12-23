// The languages the person works in. Chosen in Settings (any number of the
// supported ones, at least one); each auto-fill column can then be pinned to
// one of the chosen languages, shown as a short code (EN, HE, ...).

export const LANGUAGES = [
  { code: 'EN', name: 'English' },
  { code: 'HE', name: 'Hebrew' },
  { code: 'AR', name: 'Arabic' },
  { code: 'ES', name: 'Spanish' },
  { code: 'FR', name: 'French' },
  { code: 'DE', name: 'German' },
  { code: 'IT', name: 'Italian' },
  { code: 'PT', name: 'Portuguese' },
  { code: 'RU', name: 'Russian' },
];

export const DEFAULT_LANGUAGES = ['EN', 'HE'];

export function languageName(code) {
  const l = LANGUAGES.find((x) => x.code === code);
  return l ? l.name : '';
}

// The language a column's answer is written in, as a name for the prompt:
//  - only one language chosen in Settings -> that one, always;
//  - the column is pinned to a chosen language -> that one;
//  - otherwise '' (Auto: the language of the column's guidelines).
export function columnLanguageName(col, chosen) {
  if (chosen.length === 1) return languageName(chosen[0]);
  if (col && chosen.includes(col.autoFillLang)) return languageName(col.autoFillLang);
  return '';
}