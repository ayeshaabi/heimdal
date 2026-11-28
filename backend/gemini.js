// One place to call Gemini. Retries when Google is overloaded (429/503) and falls back to lighter models.
export async function gemini(body) {
  const { GEMINI_API_KEY, GEMINI_MODEL = "gemini-2.5-flash" } = process.env;
  if (!GEMINI_API_KEY) throw new Error("Missing GEMINI_API_KEY in .env");
  const models = [...new Set([GEMINI_MODEL, "gemini-2.5-flash-lite", "gemini-2.0-flash"])];
  let last;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
      if (r.ok) return (await r.json()).candidates[0].content;
      last = `Gemini ${model} ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (![0, 429, 500, 503].includes(r.status)) throw new Error(last); // real error (bad key etc.): don't retry
      console.warn(`[gemini] ${model} busy (${r.status}), retrying…`);
      await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
  throw new Error(`Gemini is overloaded right now. Try again in a minute. (${last})`);
}

export const geminiJson = async (prompt) =>
  JSON.parse((await gemini({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } })).parts[0].text);
