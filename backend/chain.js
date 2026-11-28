import fs from "node:fs";

const REASONS = ["OK", "FROZEN", "ZERO_AMOUNT", "UNKNOWN_SELLER", "SELLER_BLOCKED", "OVER_DAILY_CAP"];
const MAX_CHUNK = 2000, MIN_CHUNK = 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reads the vault's on-chain events: this is the permanent audit log (survives backend restarts).
export function createChain(provider, vault, startBlock, stateFile) {
  let chunk = MAX_CHUNK, pauseUntil = 0, backoff = 15_000;
  const s = { last: null, decisions: [], sellers: new Map(), blockTime: new Map(), seen: new Set(), busy: false, error: null };

  // Progress is saved to disk, so a restart continues where it stopped instead of re-reading old blocks.
  const vaultAddr = String(vault.target).toLowerCase();
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (saved.vault === vaultAddr && (!startBlock || Number(startBlock) <= saved.last)) {
      s.last = saved.last; s.decisions = saved.decisions; s.sellers = new Map(saved.sellers);
      console.log(`[sync] resumed from saved progress (block ${s.last})`);
    }
  } catch { /* first run */ }
  const save = () => { try { fs.writeFileSync(stateFile, JSON.stringify({ vault: vaultAddr, last: s.last, decisions: s.decisions, sellers: [...s.sellers] })); } catch {} };

  async function timeOf(n) {
    if (!s.blockTime.has(n)) s.blockTime.set(n, (await provider.getBlock(n)).timestamp * 1000);
    return s.blockTime.get(n);
  }

  async function handle(log) {
    let p; try { p = vault.interface.parseLog(log); } catch { return; }
    if (!p) return; // events we do not track (CapChanged, Frozen, GatewayChanged...)
    const key = `${log.transactionHash}:${log.index ?? log.logIndex}`;
    if (s.seen.has(key)) return; // never count the same event twice (e.g. after a retried block range)
    const a = p.args;
    if (p.name === "Decision") {
      s.decisions.unshift({ time: await timeOf(log.blockNumber), seller: a.seller, amount: a.amount.toString(), allowed: a.allowed, reason: REASONS[Number(a.reason)], tx: log.transactionHash });
      s.decisions.length = Math.min(s.decisions.length, 500);
    } else if (p.name === "SellerAdded") s.sellers.set(a.seller.toLowerCase(), { address: a.seller, label: a.label, strikes: 0 });
    else if (p.name === "SellerRemoved") s.sellers.delete(a.seller.toLowerCase());
    else if (p.name === "StrikeAdded") { const x = s.sellers.get(a.seller.toLowerCase()); if (x) x.strikes = Number(a.strikes); }
    else if (p.name === "StrikesCleared") { const x = s.sellers.get(a.seller.toLowerCase()); if (x) x.strikes = 0; }
    s.seen.add(key);
  }

  async function sync() {
    if (s.busy || Date.now() < pauseUntil) return;
    s.busy = true;
    try {
      const latest = await provider.getBlockNumber();
      if (s.last === null) s.last = (startBlock ? Number(startBlock) : Math.max(0, latest - 60000)) - 1;
      const address = await vault.getAddress();
      // Public RPCs limit how many blocks one log query may cover. Shrink the window on errors, grow it back on success.
      while (s.last < latest) {
        const from = s.last + 1, to = Math.min(from + chunk - 1, latest);
        try {
          const logs = await provider.getLogs({ address, fromBlock: from, toBlock: to });
          for (const l of logs) await handle(l);
          s.last = to;
          if (logs.length) save();
          chunk = Math.min(MAX_CHUNK, chunk * 2);
          await sleep(250); // stay under the public RPC rate limit
        } catch (e) {
          const msg = e.shortMessage || e.message || "";
          if (/retry|429|rate|too many|limit/i.test(msg) && !/range|block/i.test(msg)) throw e; // rate limited: keep progress, back off
          if (chunk <= MIN_CHUNK) throw e;
          chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2));
          await sleep(300);
        }
      }
      s.error = null; backoff = 15_000; save();
    } catch (e) {
      s.error = e.error?.message || e.info?.error?.message || e.shortMessage || e.message;
      backoff = Math.min(120_000, backoff * 2); pauseUntil = Date.now() + backoff;
      save();
      console.error(`[sync] ${s.error} (synced up to block ${s.last}; retrying in ${backoff / 1000}s)`);
    } finally { s.busy = false; }
  }

  return { sync, state: s };
}
