import "dotenv/config";
import fs from "node:fs";
import express from "express";
import cors from "cors";
import { ethers } from "ethers";
import { ABI, USDC_ABI } from "./abi.js";
import { parseRule } from "./parser.js";
import { assess } from "./risk.js";
import { note, recentRequests } from "./detect.js";
import { createChain } from "./chain.js";
import { runShopAgent } from "./shopagent.js";
import { makeProvider } from "./rpc.js";

const {
  RPC_URL, VAULT_ADDRESS, PRIVATE_KEY, GUARDIAN_PRIVATE_KEY, START_BLOCK,
  USDC_ADDRESS = "0x5425890298aed601595a70AB815c96711a31Bc65", // Fuji USDC
  PAYMENT_MODE = "simulate",            // "simulate" = no money moves, "real" = send test USDC
  PROTOCOL_FEE_BPS = "10",              // 0.1% projected fee on approved volume
  HOLD_THRESHOLD = "40",                // AI risk at or above this = held for owner review
  PORT = 3001,
} = process.env;
if (!VAULT_ADDRESS || !PRIVATE_KEY) {
  console.error("Missing VAULT_ADDRESS or PRIVATE_KEY in .env");
  process.exit(1);
}

// Several free Fuji RPC servers with automatic failover (see rpc.js).
const provider = makeProvider(RPC_URL);
const wallet = new ethers.Wallet(PRIVATE_KEY, provider);
const vault = new ethers.Contract(VAULT_ADDRESS, ABI, wallet);
const usdc = new ethers.Contract(USDC_ADDRESS, USDC_ABI, wallet);
const guardianVault = GUARDIAN_PRIVATE_KEY ? new ethers.Contract(VAULT_ADDRESS, ABI, new ethers.Wallet(GUARDIAN_PRIVATE_KEY, provider)) : null;
const chain = createChain(provider, vault, START_BLOCK, new URL("./sync-state.json", import.meta.url));

// Must match the Reason enum order in ShieldVault.sol. Never sent to the agent.
const REASONS = ["OK", "FROZEN", "ZERO_AMOUNT", "UNKNOWN_SELLER", "SELLER_BLOCKED", "OVER_DAILY_CAP"];

// ---- Agents (one API key each, with its own daily budget) ----
const agents = new Map();
for (const a of JSON.parse(fs.readFileSync(new URL("./agents.json", import.meta.url)))) {
  agents.set(a.key, { name: a.name, limit: ethers.parseUnits(String(a.dailyLimitUsdc), 6), suspended: false, paid: [], sellers: new Set(), reqs: [], declines: [] });
}
const agentByName = (n) => [...agents.values()].find((a) => a.name === n);
const spent24h = (a) => a.paid.filter((p) => Date.now() - p.t < 864e5).reduce((s, p) => s + p.amount, 0n);

// ---- In-memory extras (alerts, holds, payment details). The audit log itself comes from the blockchain. ----
const alerts = [], holds = [], meta = new Map();
let holdCounter = 0;
const alert = (type, agent, text) => { alerts.unshift({ time: Date.now(), type, agent, text }); alerts.length = Math.min(alerts.length, 50); console.log(`[alert] ${type} ${agent}: ${text}`); };

async function suspend(agent, why) {
  agent.suspended = true;
  alert("SUSPENDED", agent.name, `Agent suspended automatically: ${why}`);
  if (guardianVault) {
    try { await (await guardianVault.freeze()).wait(); alert("FROZEN", agent.name, "Vault frozen on-chain by the guardian key."); }
    catch (e) { console.error("[freeze] failed:", e.shortMessage || e.message); }
  }
}

// Sends the real USDC (or pretends, in simulate mode). Called only AFTER the vault approved.
async function pay(seller, amount) {
  if (PAYMENT_MODE !== "real") return { mode: "simulated", hash: null };
  if ((await usdc.balanceOf(wallet.address)) < amount) throw new Error("gateway wallet has not enough test USDC");
  const tx = await usdc.transfer(seller, amount);
  await tx.wait();
  return { mode: "real", hash: tx.hash };
}

// The whole payment pipeline: agent checks -> detection -> AI risk -> vault rules -> payment.
async function processPayment(agent, seller, amountStr, { ownerApproved = false } = {}) {
  const amount = BigInt(amountStr);
  const declined = (code = "DECLINED") => ({ approved: false, code });
  let hit = null;
  if (!ownerApproved) {
    if (agent.suspended) return declined();
    hit = note(agent, "request");
    if (hit) { await suspend(agent, hit); return declined(); }
  }

  if (spent24h(agent) + amount > agent.limit) {
    alert("AGENT_BUDGET", agent.name, `Blocked: over this agent's own daily budget of ${ethers.formatUnits(agent.limit, 6)} USDC.`);
    hit = note(agent, "decline");
    if (hit) await suspend(agent, hit);
    return declined();
  }

  if (!ownerApproved) {
    const cap = await vault.dailyCap();
    const label = chain.state.sellers.get(seller.toLowerCase())?.label;
    const r = await assess({ agent: agent.name, seller, label, amount, cap, firstTime: !agent.sellers.has(seller.toLowerCase()), recent: recentRequests(agent) });
    if (r.risk >= Number(HOLD_THRESHOLD)) {
      holds.unshift({ id: ++holdCounter, agent: agent.name, seller, amount: amountStr, risk: r.risk, reason: r.reason, ai: r.ai, time: Date.now(), status: "pending" });
      alert("HELD", agent.name, `Payment held for your review (risk ${r.risk}/100): ${r.reason}`);
      return declined("PENDING");
    }
  }

  const tx = await vault.checkPayment(seller, amount);
  const receipt = await tx.wait();
  const log = receipt.logs.map((l) => { try { return vault.interface.parseLog(l); } catch { return null; } }).find((p) => p && p.name === "Decision");
  if (!log) throw new Error("vault did not emit a Decision event");
  const allowed = log.args.allowed;
  const reason = REASONS[Number(log.args.reason)];
  meta.set(tx.hash.toLowerCase(), { agent: agent.name });
  console.log(`[pay] agent=${agent.name} seller=${seller} amount=${amountStr} allowed=${allowed} reason=${reason} tx=${tx.hash}`);

  if (!allowed) {
    hit = note(agent, "decline");
    if (hit) await suspend(agent, hit);
    chain.sync();
    return declined();
  }
  try {
    const p = await pay(seller, amount);
    meta.set(tx.hash.toLowerCase(), { agent: agent.name, payMode: p.mode, payTx: p.hash });
    agent.paid.push({ t: Date.now(), amount });
    agent.sellers.add(seller.toLowerCase());
    chain.sync(); refreshVault();
    return { approved: true, code: "APPROVED" };
  } catch (e) {
    console.error("[pay] payment failed:", e.shortMessage || e.message);
    alert("PAYMENT_FAILED", agent.name, e.shortMessage || e.message);
    return declined("ERROR");
  }
}

const app = express();
app.use(cors());
app.use(express.json());

const validInput = (seller, amount) => ethers.isAddress(seller) && /^\d+$/.test(String(amount)); // amount = USDC units (6 decimals)
const keyAuth = (req, res, next) => {
  const agent = agents.get(req.get("x-api-key"));
  if (!agent) return res.status(401).json({ approved: false, code: "UNAUTHORIZED" });
  req.agent = agent; next();
};

// Agent asks: may I pay this seller? The agent only learns APPROVED / DECLINED / PENDING.
app.post("/pay", keyAuth, async (req, res) => {
  const { seller, amount } = req.body || {};
  if (!validInput(seller, amount)) return res.status(400).json({ approved: false, code: "BAD_REQUEST" });
  try { res.json(await processPayment(req.agent, seller, String(amount))); }
  catch (e) { console.error("[pay] error:", e.shortMessage || e.message); res.status(500).json({ approved: false, code: "ERROR" }); }
});

// Report a seller fault (e.g. non-delivery). 3 strikes blocks that seller on-chain.
app.post("/strike", keyAuth, async (req, res) => {
  const { seller } = req.body || {};
  if (!ethers.isAddress(seller)) return res.status(400).json({ ok: false });
  try { await (await vault.addStrike(seller)).wait(); chain.sync(); res.json({ ok: true }); }
  catch (e) { console.error("[strike] error:", e.shortMessage || e.message); res.status(500).json({ ok: false }); }
});

// Owner actions (approve/reject a held payment, suspend/resume an agent). Proven by a MetaMask signature.
app.post("/admin", async (req, res) => {
  const { action, target, ts, signature } = req.body || {};
  try {
    if (Math.abs(Date.now() - Number(ts)) > 5 * 60_000) return res.status(400).json({ error: "signature expired" });
    const who = ethers.verifyMessage(`Heimdal:${action}:${target}:${ts}`, signature).toLowerCase();
    if (!vaultCache.owner) await refreshVault();
    const [owner, guardian] = [vaultCache.owner, vaultCache.guardian].map((a) => (a || "").toLowerCase());
    if (who !== owner && who !== guardian) return res.status(403).json({ error: "not the vault owner or guardian" });

    if (action === "suspend" || action === "resume") {
      const a = agentByName(target); if (!a) return res.status(404).json({ error: "unknown agent" });
      a.suspended = action === "suspend"; a.declines = []; a.reqs = [];
      alert(action === "suspend" ? "SUSPENDED" : "RESUMED", a.name, `Agent ${action}d by owner.`);
      return res.json({ ok: true });
    }
    const hold = holds.find((h) => h.id === Number(target) && h.status === "pending");
    if (!hold) return res.status(404).json({ error: "hold not found" });
    if (action === "reject") { hold.status = "rejected"; return res.json({ ok: true }); }
    if (action === "approve") {
      hold.status = "approved";
      const result = await processPayment(agentByName(hold.agent), hold.seller, hold.amount, { ownerApproved: true });
      hold.result = result.code;
      return res.json({ ok: true, result: result.code });
    }
    res.status(400).json({ error: "unknown action" });
  } catch (e) { console.error("[admin] error:", e.shortMessage || e.message); res.status(500).json({ error: "failed" }); }
});

// Plain-English rule -> proposed vault calls (the dashboard signs them with the owner's MetaMask).
app.post("/parse-rule", async (req, res) => {
  const { text } = req.body || {};
  if (!text || typeof text !== "string" || text.length > 500) return res.status(400).json({ error: "text required" });
  try { res.json(await parseRule(text, await vault.dailyCap())); }
  catch (e) { console.error("[parse-rule] error:", e.message); res.status(500).json({ error: "could not parse rule" }); }
});

// Runs the real Gemini shopping agent (as ShopBot). The AI decides the payments; Heimdal checks each one.
let agentRunning = false;
app.post("/agent/run", async (req, res) => {
  const { task, careful = false } = req.body || {};
  if (!task || typeof task !== "string" || task.length > 300) return res.status(400).json({ error: "task required" });
  const seller = process.env.SHOP_SELLER || [...chain.state.sellers.values()].find((s) => s.strikes < 3)?.address;
  if (!seller) return res.status(400).json({ error: "Approve at least one seller first (Sellers page)." });
  if (agentRunning) return res.status(409).json({ error: "The agent is already running." });
  const agent = [...agents.values()][0];
  agentRunning = true;
  try {
    const steps = await runShopAgent(task, { seller, careful: !!careful, pay: async (s, units) => {
      try { return (await processPayment(agent, s, units)).code; }
      catch (e) { console.error("[agent pay] error:", e.shortMessage || e.message); return "ERROR"; }
    } });
    res.json({ agent: agent.name, steps });
  } catch (e) {
    console.error("[agent] error:", e.message);
    res.status(503).json({ error: e.message });
  } finally { agentRunning = false; }
});

// Everything the dashboard needs in one call.
// Vault state is read in the background (every 10s) so dashboard polling doesn't flood the public RPC.
const vaultCache = { status: null, owner: null, guardian: null, rolesAt: 0, pauseUntil: 0, backoff: 10_000 };
async function refreshVault() {
  if (Date.now() < vaultCache.pauseUntil) return;
  try {
    const [frozen, dailyCap, spentInWindow] = [await vault.frozen(), await vault.dailyCap(), await vault.spentInWindow()];
    vaultCache.status = { frozen, dailyCap: dailyCap.toString(), spentInWindow: spentInWindow.toString() };
    if (Date.now() - vaultCache.rolesAt > 300_000) {
      vaultCache.owner = await vault.owner(); vaultCache.guardian = await vault.guardian(); vaultCache.rolesAt = Date.now();
    }
    vaultCache.backoff = 10_000;
  } catch (e) {
    vaultCache.backoff = Math.min(120_000, vaultCache.backoff * 2);
    vaultCache.pauseUntil = Date.now() + vaultCache.backoff;
    console.error(`[vault] read failed: ${e.shortMessage || e.message}. Retrying in ${vaultCache.backoff / 1000}s.`);
  }
}

app.get("/overview", async (_req, res) => {
  const { status, owner, guardian } = vaultCache;
  const decisions = chain.state.decisions.map((d) => ({ ...d, ...(meta.get(d.tx.toLowerCase()) || {}) }));
  const volume = decisions.filter((d) => d.allowed).reduce((s, d) => s + BigInt(d.amount), 0n);
  res.json({
    status, owner, guardian, gateway: wallet.address, decisions, alerts, holds: holds.slice(0, 20),
    sellers: [...chain.state.sellers.values()],
    agents: [...agents.values()].map((a) => ({ name: a.name, suspended: a.suspended, limit: a.limit.toString(), spent: spent24h(a).toString() })),
    money: { mode: PAYMENT_MODE, volume: volume.toString(), feeBps: Number(PROTOCOL_FEE_BPS), fee: ((volume * BigInt(PROTOCOL_FEE_BPS)) / 10000n).toString() },
    syncError: chain.state.error,
  });
});

// Audit log download.
app.get("/export.csv", (_req, res) => {
  const rows = chain.state.decisions.map((d) => {
    const m = meta.get(d.tx.toLowerCase()) || {};
    const label = chain.state.sellers.get(d.seller.toLowerCase())?.label || "";
    return [new Date(d.time).toISOString(), d.seller, label, ethers.formatUnits(d.amount, 6), d.allowed ? "APPROVED" : "DECLINED", d.reason, m.agent || "", m.payMode || "", m.payTx || "", d.tx].join(",");
  });
  res.type("text/csv").attachment("heimdal-audit.csv").send(["time,seller,label,amount_usdc,decision,reason,agent,payment_mode,payment_tx,vault_tx", ...rows].join("\n"));
});

// Stagger the start so the public RPC isn't hit with everything at once.
refreshVault().then(() => chain.sync());
setInterval(refreshVault, 10_000);
setInterval(chain.sync, 15_000);
app.listen(PORT, () => console.log(`Heimdal gateway ${wallet.address} -> vault ${VAULT_ADDRESS} on :${PORT} (payments: ${PAYMENT_MODE})${guardianVault ? " [auto-freeze on]" : ""}\nRPC servers: ${provider.urls.join(", ")}`));
