1. `npm install`
2. Copy `.env.example` to `.env`. Paste PRIVATE_KEY (gateway test wallet) and GEMINI_API_KEY.
   - PAYMENT_MODE=simulate: nothing is paid. PAYMENT_MODE=real: the gateway wallet sends Fuji test USDC (get it free at https://faucet.circle.com, choose Avalanche Fuji).
   - GUARDIAN_PRIVATE_KEY (optional): lets AgentShield freeze the vault on-chain when it detects an attack.
3. Agents and their API keys/daily budgets are in `agents.json`. Change the demo key before showing it publicly.
4. The vault OWNER must call `setGateway(<gateway wallet address>)` in Remix once.
5. `node server.js`  (the first start reads past vault events from the blockchain; it can take ~30 seconds)
