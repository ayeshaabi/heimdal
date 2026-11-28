import { ethers } from "ethers";
import { geminiJson } from "./gemini.js";

// Turns a plain-English rule into ShieldVault calls. Gemini only proposes; the owner signs in MetaMask.
const PROMPT = `You convert a wallet owner's spending rule into JSON actions for a smart-contract vault.
Allowed actions (use only these):
{"fn":"setDailyCap","usdc":"<number of USDC per day>"}
{"fn":"addSeller","seller":"<0x address>","label":"<short name>"}   (allow / approve / trust a seller)
{"fn":"removeSeller","seller":"<0x address>"}                       (block / ban / remove a seller)
{"fn":"freeze"}                                                       (stop all payments)
{"fn":"unfreeze"}                                                     (resume payments)
Never invent addresses; only use addresses written in the rule. If nothing matches, return an empty list.
Reply with JSON only: {"actions":[...],"summary":"<one short sentence>"}
Rule: `;

export async function parseRule(text, currentCap) {
  const out = await geminiJson(PROMPT + text);

  // Validate everything Gemini returns before it becomes a contract call.
  const lower = text.toLowerCase();
  const calls = [];
  for (const a of out.actions || []) {
    const addrOk = ethers.isAddress(a.seller) && lower.includes(a.seller.toLowerCase());
    if (a.fn === "setDailyCap" && /^\d+(\.\d{1,6})?$/.test(String(a.usdc))) {
      const cap = ethers.parseUnits(String(a.usdc), 6);
      if (cap > currentCap) calls.push({ fn: "raiseCap", args: [cap.toString()], text: `Raise daily cap to ${a.usdc} USDC` });
      else if (cap < currentCap) calls.push({ fn: "lowerCap", args: [cap.toString()], text: `Lower daily cap to ${a.usdc} USDC` });
    } else if (a.fn === "addSeller" && addrOk) {
      calls.push({ fn: "addSeller", args: [a.seller, String(a.label || "seller").slice(0, 32)], text: `Approve seller ${a.seller}` });
    } else if (a.fn === "removeSeller" && addrOk) {
      calls.push({ fn: "removeSeller", args: [a.seller], text: `Block seller ${a.seller}` });
    } else if (a.fn === "freeze") {
      calls.push({ fn: "freeze", args: [], text: "Freeze all payments" });
    } else if (a.fn === "unfreeze") {
      calls.push({ fn: "unfreeze", args: [], text: "Unfreeze payments" });
    }
  }
  return { summary: out.summary || "", calls };
}
