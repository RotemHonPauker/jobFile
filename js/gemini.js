// Thin wrapper around the Gemini API, called directly from the browser with the
// user's own API key (BYOK), same pattern as Fraza.
//
// If Google renames/retires this model by the time you read this, this is the
// only line to change:
import { CHAT_SYSTEM_INSTRUCTION } from './prompts.js';

const MODEL = 'gemini-3.6-flash';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

function apiError(status, bodyText) {
  if (status === 400 || status === 403) return { code: 'bad_key', status, bodyText };
  if (status === 429) return { code: 'rate_limited', status, bodyText };
  return { code: 'network', status, bodyText };
}

// history: [{role:'user'|'assistant', content:string}], ending on a user message.
// opts.onDelta(accumulatedText) is called as streamed text arrives.
// Returns {text, sources:[{url,title}]}.
// There's no document/file attachment here by design - the user pastes
// plain text (e.g. a job posting) straight into the chat as a message.
export async function chat(apiKey, history, opts = {}) {
  const contents = history.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetch(
    API_BASE + MODEL + ':streamGenerateContent?alt=sse&key=' + encodeURIComponent(apiKey),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: CHAT_SYSTEM_INSTRUCTION }] },
        contents,
        tools: [{ google_search: {} }],
      }),
    }
  );

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw apiError(res.status, bodyText);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  const sourcesByUrl = new Map();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep the last (possibly partial) line for next time
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      let chunk;
      try {
        chunk = JSON.parse(jsonStr);
      } catch {
        continue;
      }
      const cand = chunk.candidates && chunk.candidates[0];
      if (!cand) continue;
      const parts = (cand.content && cand.content.parts) || [];
      for (const p of parts) {
        if (typeof p.text === 'string') accumulated += p.text;
      }
      const gm = cand.groundingMetadata;
      if (gm && Array.isArray(gm.groundingChunks)) {
        for (const gc of gm.groundingChunks) {
          const web = gc.web;
          if (web && web.uri && !sourcesByUrl.has(web.uri)) {
            sourcesByUrl.set(web.uri, { url: web.uri, title: web.title || web.uri });
          }
        }
      }
      if (opts.onDelta) opts.onDelta(accumulated);
    }
  }

  return { text: accumulated, sources: Array.from(sourcesByUrl.values()) };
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