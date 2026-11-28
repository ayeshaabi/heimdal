import { ethers } from "ethers";

// Free public Avalanche Fuji RPC servers. If one rate-limits us, we switch to the next automatically.
const DEFAULT_URLS = [
  "https://api.avax-test.network/ext/bc/C/rpc",
  "https://avalanche-fuji-c-chain-rpc.publicnode.com",
  "https://avalanche-fuji.drpc.org",
];
const isRateLimit = (msg = "") => /rate|limit|too many|429|capacity|exceeded/i.test(msg);

export class MultiRpcProvider extends ethers.JsonRpcProvider {
  constructor(urls) {
    // batchMaxCount 1: public RPCs reject batched requests ("could not coalesce error").
    super(urls[0], 43113, { batchMaxCount: 1, staticNetwork: true, pollingInterval: 4000 });
    this.urls = urls;
    this.i = 0;
  }

  get url() { return this.urls[this.i]; }

  _getConnection() {
    const req = new ethers.FetchRequest(this.url);
    req.timeout = 15000;
    req.setThrottleParams({ maxAttempts: 2 }); // fail fast on 429 and try the next server instead
    return req;
  }

  async _send(payload) {
    let lastErr;
    for (let tries = 0; tries < this.urls.length * 2; tries++) {
      try {
        const resp = await super._send(payload);
        const rpcErr = resp.find((r) => r.error && isRateLimit(r.error.message));
        if (!rpcErr) return resp;
        lastErr = new Error(rpcErr.error.message);
      } catch (e) { lastErr = e; }
      const from = this.url;
      this.i = (this.i + 1) % this.urls.length;
      console.warn(`[rpc] ${from} is busy (${(lastErr.shortMessage || lastErr.message).slice(0, 80)}). Switching to ${this.url}`);
      if (this.i === 0) await new Promise((r) => setTimeout(r, 2000)); // all servers tried once: short pause
    }
    throw lastErr;
  }
}

export function makeProvider(rpcUrlEnv) {
  const mine = (rpcUrlEnv || "").split(",").map((u) => u.trim()).filter(Boolean);
  return new MultiRpcProvider([...new Set([...mine, ...DEFAULT_URLS])]);
}
