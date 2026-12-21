// Thin wrapper around the Gemini API, called directly from the browser with the
// user's own API key (BYOK), same pattern as Fraza.
//
// If Google renames/retires this model by the time you read this, this is the
// only line to change:

const MODEL = 'gemini-3.6-flash';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

function apiError(status, bodyText) {
  if (status === 400 || status === 403) return { code: 'bad_key', status, bodyText };
  if (status === 429) return { code: 'rate_limited', status, bodyText };
  return { code: 'network', status, bodyText };
}

// Asks Gemini to return a strict JSON object (no web search - pure analysis of
// text already in hand). Returns the parsed object.
export async function extractJson(apiKey, prompt) {
  const res = await fetch(API_BASE + MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Plain text in, plain text out (no web search, no JSON mode) - used to write
// or polish a column's auto-fill prompt.
export async function generateText(apiKey, prompt) {
  const res = await fetch(API_BASE + MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }
  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('').trim();
}

// Sends a file (as base64) together with an instruction and returns the
// reply text - used to turn a PDF resume into plain text. No web search.
export async function readFileAsText(apiKey, prompt, mimeType, base64) {
  const res = await fetch(API_BASE + MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mimeType, data: base64 } }, { text: prompt }] }],
    }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }
  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('').trim();
}

// Web-grounded answer that is expected to be one JSON object. Grounded
// search and JSON mode can't be combined in one request, so the JSON is asked
// for in the prompt and cut out of the reply text. Returns the parsed object,
// or null when the reply holds no valid JSON object.
export async function searchJson(apiKey, prompt) {
  const res = await fetch(API_BASE + MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
    }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }
  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

// A cheap call just to confirm the key works, used by the setup screen.
export async function testApiKey(apiKey) {
  const res = await fetch(API_BASE + MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }
  return true;
}