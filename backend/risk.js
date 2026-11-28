import { geminiJson } from "./gemini.js";
// AI risk check. Heuristics score every payment; Gemini explains and can only RAISE the risk, never lower it.
export function heuristic({ amount, cap, firstTime, recent }) {
  let risk = 0;
  const ratio = cap > 0n ? Number((amount * 100n) / cap) : 100; // percent of daily cap
  if (ratio >= 100) risk += 60; else if (ratio >= 50) risk += 40; else if (ratio >= 25) risk += 20;
  if (firstTime) risk += 15;
  if (recent >= 3) risk += 15;
  return Math.min(100, risk);
}

export async function assess(ctx) {
  const base = heuristic(ctx);
  const out = { risk: base, reason: base >= 20 ? "Unusual compared with normal spending." : "Looks normal.", ai: false };
  if (base < 20 || !process.env.GEMINI_API_KEY) return out; // only ask the AI about unusual payments

  const prompt = `You are a fraud analyst for an AI agent's crypto wallet. Rate how risky this payment request is.
Facts: agent="${ctx.agent}", seller label="${ctx.label || "unknown"}", amount=${Number(ctx.amount) / 1e6} USDC,
daily limit=${Number(ctx.cap) / 1e6} USDC, first payment to this seller=${ctx.firstTime}, requests from this agent in the last minute=${ctx.recent}.
Reply JSON only: {"risk": <0-100>, "reason": "<one short plain-English sentence>"}`;
  try {
    const j = await geminiJson(prompt);
    const aiRisk = Math.max(0, Math.min(100, Math.round(Number(j.risk))));
    if (Number.isFinite(aiRisk)) return { risk: Math.max(base, aiRisk), reason: String(j.reason || out.reason).slice(0, 200), ai: true };
  } catch (e) {
    console.error("[risk] Gemini unavailable, using heuristic:", e.message);
  }
  return out;
}
