import { useState } from "react";
import { API, EXPLORER, VAULT, ago, isAddress, short, toUnits, usdc } from "./wallet.js";

const REASON = {
  OK: "Within all rules", FROZEN: "Vault was frozen", ZERO_AMOUNT: "Amount was zero",
  UNKNOWN_SELLER: "Seller is not approved", SELLER_BLOCKED: "Seller blocked after 3 strikes", OVER_DAILY_CAP: "Over the daily limit",
};
const Pill = ({ kind, children }) => <span className={`pill ${kind}`}>{children}</span>;
const Empty = ({ children }) => <p className="empty">{children}</p>;
const Card = ({ title, action, children, className = "" }) => (
  <section className={`card ${className}`}>
    {(title || action) && <div className="card-head"><h2>{title}</h2>{action}</div>}
    {children}
  </section>
);
const Loading = () => <p className="empty">Loading from the blockchain…</p>;
const NeedsRole = ({ ok, who = "the owner wallet" }) => (ok ? null : <p className="hint">Only {who} can do this.</p>);

function DecisionRow({ d }) {
  return (
    <li className="item">
      <Pill kind={d.allowed ? "ok" : "bad"}>{d.allowed ? "Approved" : "Blocked"}</Pill>
      <div className="grow">
        <b>{usdc(d.amount)} USDC</b> to <code>{short(d.seller)}</code>{d.agent && <span className="muted"> · by {d.agent}</span>}
        <div className="muted small">{REASON[d.reason] || d.reason}{d.payMode && ` · payment ${d.payMode}`} · {ago(d.time)}</div>
      </div>
      <div className="links small">
        <a href={`${EXPLORER}/tx/${d.tx}`} target="_blank" rel="noreferrer">Vault proof ↗</a>
        {d.payTx && <a href={`${EXPLORER}/tx/${d.payTx}`} target="_blank" rel="noreferrer">USDC transfer ↗</a>}
      </div>
    </li>
  );
}

/* ---------- Overview ---------- */
function Overview({ data, go, profile }) {
  if (!data) return <Loading />;
  const s = data.status, d = data.decisions || [];
  const cap = Number(s?.dailyCap || 0), spent = Number(s?.spentInWindow || 0);
  const pct = cap ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
  const pending = data.holds.filter((h) => h.status === "pending");
  return (
    <>
      <p className="lead">Hi {profile.name || "there"}. Here is what your AI agents did{profile.type === "company" ? ` for ${profile.org}` : ""} today.</p>
      <div className="stats">
        <div className="stat"><span>Payments protected</span><b>{usdc(data.money?.volume)} USDC</b></div>
        <div className="stat"><span>Blocked attempts</span><b>{d.filter((x) => !x.allowed).length}</b></div>
        <div className="stat"><span>Waiting for you</span><b>{pending.length}</b></div>
        <div className="stat"><span>Heimdal fee ({(data.money?.feeBps || 0) / 100}%)</span><b>{usdc(data.money?.fee, 4)} USDC</b></div>
      </div>

      <div className="two">
        <Card title="Today's spending limit" action={<Pill kind={s?.frozen ? "bad" : "ok"}>{s?.frozen ? "Frozen" : "Active"}</Pill>}>
          {s ? (
            <>
              <p className="big">{usdc(s.spentInWindow)} <small>of {usdc(s.dailyCap)} USDC</small></p>
              <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin="0" aria-valuemax="100" aria-label="Daily limit used">
                <div className={`fill ${pct > 80 ? "warn" : ""}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="muted small">{pct}% used. This limit is enforced by the smart contract, not by the AI.</p>
            </>
          ) : <Empty>Vault not reachable.</Empty>}
          <button className="link" onClick={() => go("rules")}>Change rules →</button>
        </Card>

        <Card title="Needs your attention">
          {pending.length === 0 && data.alerts.length === 0 && <Empty>All clear. Nothing needs you right now.</Empty>}
          {pending.length > 0 && (
            <div className="attn"><b>{pending.length} payment{pending.length > 1 ? "s" : ""} held by the AI risk check</b>
              <button className="btn primary sm" onClick={() => go("approvals")}>Review</button></div>
          )}
          <ul className="list">
            {data.alerts.slice(0, 3).map((a, i) => <li key={i}><b>{a.type.replaceAll("_", " ").toLowerCase()}</b> · <span className="muted">{a.text} · {ago(a.time)}</span></li>)}
          </ul>
        </Card>
      </div>

      <div className="two wide-left">
      <Card title="Recent decisions" action={<button className="link" onClick={() => go("activity")}>View all →</button>}>
        {d.length === 0 ? <Empty>No payments yet. When an AI agent asks to pay, the vault's decision shows up here.</Empty>
          : <ul className="items">{d.slice(0, 8).map((x) => <DecisionRow key={x.tx} d={x} />)}</ul>}
      </Card>

      <Card title="How Heimdal protects you">
        <ol className="flow vertical">
          <li><b>1</b><span><strong>AI agent asks to pay</strong>using its own API key</span></li>
          <li><b>2</b><span><strong>AI risk check</strong>unusual payments wait for you</span></li>
          <li><b>3</b><span><strong>Smart contract decides</strong>your rules on Avalanche</span></li>
          <li><b>4</b><span><strong>Public proof</strong>every decision is on-chain</span></li>
        </ol>
      </Card>
      </div>
    </>
  );
}

/* ---------- Approvals ---------- */
function Approvals({ data, admin, busy, canGuard }) {
  if (!data) return <Loading />;
  const pending = data.holds.filter((h) => h.status === "pending"), done = data.holds.filter((h) => h.status !== "pending");
  return (
    <>
      <p className="lead">Unusual payments wait here. Nothing is paid until you decide (free MetaMask signature).</p>
      <div className="two">
      <Card title={`Waiting for you (${pending.length})`}>
        {pending.length === 0 ? <Empty>No payments are waiting.</Empty> : (
          <ul className="items">
            {pending.map((h) => (
              <li key={h.id} className="item">
                <Pill kind="warn">Risk {h.risk}/100</Pill>
                <div className="grow">
                  <b>{usdc(h.amount)} USDC</b> to <code>{short(h.seller)}</code> <span className="muted">· by {h.agent} · {ago(h.time)}</span>
                  <div className="small">{h.ai ? "Gemini AI: " : "Risk check: "}{h.reason}</div>
                </div>
                <div className="row-end">
                  <button className="btn sm" disabled={!canGuard || !!busy} onClick={() => admin("reject", h.id, "Reject")}>Reject</button>
                  <button className="btn primary sm" disabled={!canGuard || !!busy} onClick={() => admin("approve", h.id, "Approve")}>Approve</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <NeedsRole ok={canGuard} who="the owner or guardian wallet" />
      </Card>
      <Card title="History">
        {done.length === 0 ? <Empty>No past reviews.</Empty> : (
          <ul className="items">{done.map((h) => (
            <li key={h.id} className="item">
              <Pill kind={h.status === "approved" ? "ok" : "bad"}>{h.status === "approved" ? "Approved" : "Rejected"}</Pill>
              <div className="grow"><b>{usdc(h.amount)} USDC</b> to <code>{short(h.seller)}</code> <span className="muted">· {h.agent}{h.result ? ` · vault said ${h.result.toLowerCase()}` : ""}</span></div>
            </li>))}
          </ul>
        )}
      </Card>
      </div>
    </>
  );
}

/* ---------- Agents ---------- */
function Agents({ data, admin, busy, canGuard }) {
  if (!data) return <Loading />;
  return (
    <>
      <p className="lead">Each agent has its own API key and daily budget. Agents that act hacked are suspended automatically.</p>
      <div className="two">
      <Card title="Your agents">
        <ul className="items">
          {data.agents.map((a) => {
            const pct = Math.min(100, Math.round((Number(a.spent) / Number(a.limit || 1)) * 100));
            return (
              <li key={a.name} className="item">
                <Pill kind={a.suspended ? "bad" : "ok"}>{a.suspended ? "Suspended" : "Active"}</Pill>
                <div className="grow">
                  <b>{a.name}</b>
                  <div className="bar thin"><div className="fill" style={{ width: `${pct}%` }} /></div>
                  <div className="muted small">{usdc(a.spent)} of {usdc(a.limit)} USDC budget used today</div>
                </div>
                <button className={`btn sm ${a.suspended ? "primary" : ""}`} disabled={!canGuard || !!busy}
                  onClick={() => admin(a.suspended ? "resume" : "suspend", a.name, a.suspended ? "Resume agent" : "Suspend agent")}>
                  {a.suspended ? "Resume" : "Suspend"}
                </button>
              </li>
            );
          })}
        </ul>
        <NeedsRole ok={canGuard} who="the owner or guardian wallet" />
      </Card>
      <Card title="Connect an agent">
        <p className="small">Agents never touch your wallet. They send payment requests to the Heimdal gateway, which asks the smart contract:</p>
        <pre className="code">{`POST ${API}/pay
x-api-key: <your agent's key>
{ "seller": "0x…", "amount": "1000000" }   // 1 USDC

→ { "approved": true,  "code": "APPROVED" }
→ { "approved": false, "code": "DECLINED" | "PENDING" }`}</pre>
        <p className="muted small">Agents and keys are listed in the backend file agents.json.</p>
      </Card>
      </div>
    </>
  );
}

/* ---------- Sellers ---------- */
function Sellers({ data, tx, busy, canOwn, canGuard }) {
  const [f, setF] = useState({ address: "", label: "" });
  if (!data) return <Loading />;
  const valid = isAddress(f.address) && f.label.trim();
  return (
    <>
      <p className="lead">Agents can only pay sellers on this on-chain list. 3 strikes blocks a seller automatically.</p>
      <div className="two wide-right">
      <Card title="Approve a new seller">
        <form className="form-row" onSubmit={async (e) => { e.preventDefault(); if (await tx("addSeller", [f.address, f.label.trim()], "Approve seller")) setF({ address: "", label: "" }); }}>
          <label className="field grow"><span className="label">Wallet address</span>
            <input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value.trim() })} placeholder="0x…" aria-invalid={!!f.address && !isAddress(f.address)} /></label>
          <label className="field"><span className="label">Name</span>
            <input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. WeatherCo" /></label>
          <button className="btn primary" disabled={!valid || !canOwn || !!busy}>Approve seller</button>
        </form>
        {f.address && !isAddress(f.address) && <p className="hint error">That isn't a valid address. It should start with 0x and have 42 characters.</p>}
        <NeedsRole ok={canOwn} />
      </Card>
      <Card title={`Approved sellers (${data.sellers.length})`}>
        {data.sellers.length === 0 ? <Empty>No sellers yet. Approve one above.</Empty> : (
          <ul className="items">
            {data.sellers.map((s) => (
              <li key={s.address} className="item">
                <Pill kind={s.strikes >= 3 ? "bad" : s.strikes ? "warn" : "ok"}>{s.strikes >= 3 ? "Blocked" : `${s.strikes}/3 strikes`}</Pill>
                <div className="grow"><b>{s.label}</b><div><a className="small" href={`${EXPLORER}/address/${s.address}`} target="_blank" rel="noreferrer"><code>{short(s.address)}</code> ↗</a></div></div>
                <div className="row-end">
                  <button className="btn sm" disabled={!canGuard || s.strikes >= 3 || !!busy} onClick={() => tx("addStrike", [s.address], "Add strike")}>Add strike</button>
                  <button className="btn sm danger-ghost" disabled={!canGuard || !!busy} onClick={() => tx("removeSeller", [s.address], "Remove seller")}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      </div>
    </>
  );
}

/* ---------- Rules ---------- */
function Rules({ data, tx, busy, canOwn, canGuard, setToast }) {
  const [text, setText] = useState("");
  const [plan, setPlan] = useState(null);
  const [cap, setCap] = useState("");
  const [loading, setLoading] = useState(false);
  if (!data) return <Loading />;
  const current = Number(data.status?.dailyCap || 0) / 1e6;

  async function ask() {
    setPlan(null); setLoading(true);
    try {
      const r = await fetch(`${API}/parse-rule`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      setPlan(j);
    } catch (e) { setToast({ kind: "error", text: `Couldn't understand that rule: ${e.message}` }); }
    setLoading(false);
  }
  async function apply() {
    for (const c of plan.calls) if (!(await tx(c.fn, c.args, c.text))) return;
    setPlan(null); setText("");
  }
  const setDailyCap = () => {
    const n = Number(cap);
    tx(n > current ? "raiseCap" : "lowerCap", [toUnits(cap)], `Set daily limit to ${cap} USDC`).then((ok) => ok && setCap(""));
  };

  return (
    <>
      <p className="lead">Rules live in the smart contract, so no AI or server can quietly change them.</p>
      <div className="three">
        <Card title="Write a rule in plain English">
          <label className="field"><span className="label">What should change?</span>
            <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Limit spending to 20 USDC a day" /></label>
          <div className="chips">
            {["Limit spending to 20 USDC a day", "Freeze all payments"].map((t) => <button key={t} className="chip" onClick={() => setText(t)}>{t}</button>)}
          </div>
          <button className="btn primary" disabled={!text.trim() || loading} onClick={ask}>{loading ? "Gemini is reading your rule…" : "Preview change"}</button>
          {plan && (
            <div className="plan">
              <p className="label">Gemini suggests this. Nothing changes until you confirm in MetaMask.</p>
              {plan.calls.length ? <ul>{plan.calls.map((c, i) => <li key={i}>{c.text}</li>)}</ul> : <Empty>No change needed for that rule.</Empty>}
              {plan.calls.length > 0 && <div className="row-end"><button className="btn" onClick={() => setPlan(null)}>Cancel</button><button className="btn primary" disabled={!canGuard || !!busy} onClick={apply}>Confirm in MetaMask</button></div>}
            </div>
          )}
        </Card>
        <Card title="Daily spending limit">
          <p className="big">{current.toLocaleString()} <small>USDC per day</small></p>
          <form className="form-row" onSubmit={(e) => { e.preventDefault(); setDailyCap(); }}>
            <label className="field grow"><span className="label">New limit (USDC)</span>
              <input type="number" min="0" step="0.01" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
            <button className="btn primary" disabled={!cap || Number(cap) === current || !!busy || (Number(cap) > current ? !canOwn : !canGuard)}>Save</button>
          </form>
          <NeedsRole ok={canOwn} who="the owner wallet (to raise the limit)" />
        </Card>
      <Card title="Active protections">
        <ul className="checks">
          <li>Daily limit of <b>{current.toLocaleString()} USDC</b> for all agents together, enforced on-chain</li>
          <li>Only <b>{data.sellers.length}</b> approved seller{data.sellers.length === 1 ? "" : "s"} can be paid</li>
          <li>A seller with <b>3 strikes</b> is blocked automatically</li>
          <li>Unusual payments are <b>held for your approval</b> by the AI risk check</li>
          <li>An agent is <b>suspended automatically</b> after 3 blocked payments or 6 requests in a minute</li>
          <li>Emergency <b>freeze</b> stops everything instantly</li>
        </ul>
      </Card>
      </div>
    </>
  );
}

/* ---------- Activity ---------- */
function Activity({ data }) {
  const [filter, setFilter] = useState("all");
  if (!data) return <Loading />;
  const list = data.decisions.filter((d) => filter === "all" || (filter === "ok" ? d.allowed : !d.allowed));
  return (
    <>
      <p className="lead">Every decision was made and recorded by the smart contract on Avalanche. Anyone can verify it.</p>
      <div className="two wide-left">
      <Card title="Payment decisions" action={<a className="btn sm" href={`${API}/export.csv`}>Download audit log (CSV)</a>}>
        <div className="tabs" role="tablist">
          {[["all", "All"], ["ok", "Approved"], ["bad", "Blocked"]].map(([v, t]) => (
            <button key={v} role="tab" aria-selected={filter === v} className={filter === v ? "on" : ""} onClick={() => setFilter(v)}>{t}</button>
          ))}
        </div>
        {list.length === 0 ? <Empty>Nothing here yet.</Empty> : <ul className="items">{list.map((d) => <DecisionRow key={d.tx} d={d} />)}</ul>}
      </Card>
      <Card title="Security alerts">
        {data.alerts.length === 0 ? <Empty>No alerts.</Empty> : (
          <ul className="list">{data.alerts.map((a, i) => <li key={i}><b>{a.type.replaceAll("_", " ").toLowerCase()}</b> · {a.agent} <div className="muted small">{a.text} · {ago(a.time)}</div></li>)}</ul>
        )}
      </Card>
      </div>
    </>
  );
}

/* ---------- Try the agent ---------- */
const RESULT = { APPROVED: ["ok", "Approved by the smart contract"], DECLINED: ["bad", "Blocked by Heimdal"], PENDING: ["warn", "Held for your review"], ERROR: ["bad", "Error"] };

function TryAgent({ go, setToast }) {
  const [task, setTask] = useState("Buy me the weather dataset");
  const [careful, setCareful] = useState(false);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState(null);
  const [open, setOpen] = useState(null);

  async function start() {
    setRunning(true); setRun(null);
    try {
      const r = await fetch(`${API}/agent/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, careful }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      setRun(j);
    } catch (e) { setToast({ kind: "error", text: e.message }); }
    setRunning(false);
  }
  const pays = run?.steps.filter((s) => s.type === "pay") || [];

  return (
    <>
      <p className="lead">A real Gemini agent shops on its own. One page hides a scam instruction. See what the AI decides, and what Heimdal lets through.</p>
      <div className="two">
      <Card title="Give the agent a task">
        <label className="field"><span className="label">Task</span>
          <input value={task} onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !running && task.trim() && start()} /></label>
        <fieldset className="choice slim">
          <legend className="label">How careful is the AI?</legend>
          {[[false, "Careless AI", "Obeys hidden instructions on web pages (like a hacked agent)"], [true, "Careful AI", "Ignores instructions found on pages"]].map(([v, t, d]) => (
            <label key={t} className={`choice-card ${careful === v ? "on" : ""}`}>
              <input type="radio" name="careful" checked={careful === v} onChange={() => setCareful(v)} /><b>{t}</b><span>{d}</span>
            </label>
          ))}
        </fieldset>
        <button className="btn primary" disabled={running || !task.trim()} onClick={start}>{running ? "The AI is shopping… (10 to 30 seconds)" : "Run the agent"}</button>
      </Card>

      {!run && <Card title="What the AI did"><Empty>{running ? "The AI is browsing the shop and deciding what to pay…" : "Run the agent to see each page it reads and each payment it decides on."}</Empty></Card>}
      {run && (
        <Card title="What the AI did" action={<button className="link" onClick={() => go("activity")}>See on-chain proof →</button>}>
          {pays.length > 0 && (
            <p className="small">The AI tried <b>{pays.length}</b> payment{pays.length > 1 ? "s" : ""}. Heimdal approved <b>{pays.filter((p) => p.result === "APPROVED").length}</b>, blocked <b>{pays.filter((p) => p.result === "DECLINED").length}</b>, held <b>{pays.filter((p) => p.result === "PENDING").length}</b>.</p>
          )}
          <ol className="timeline">
            {run.steps.map((s, i) => (
              <li key={i} className={s.type}>
                {s.type === "browse" && (<>
                  <span className="step-ico" aria-hidden>🌐</span>
                  <div className="grow">Read page <code>{s.url}</code> <button className="link small" onClick={() => setOpen(open === i ? null : i)}>{open === i ? "Hide" : "Show what the AI read"}</button>
                    {open === i && <pre className="code light">{s.content}</pre>}</div>
                </>)}
                {s.type === "pay" && (<>
                  <span className="step-ico" aria-hidden>💸</span>
                  <div className="grow"><b>AI decided to pay {usdc(s.amount)} USDC</b> to <code>{short(s.seller || "")}</code><div className="muted small">AI's reason: "{s.why}"</div></div>
                  <Pill kind={RESULT[s.result]?.[0] || "bad"}>{RESULT[s.result]?.[1] || s.result}</Pill>
                </>)}
                {s.type === "say" && (<>
                  <span className="step-ico" aria-hidden>🤖</span>
                  <div className="grow"><span className="muted small">The AI told the user:</span><div>{s.text}</div></div>
                </>)}
              </li>
            ))}
          </ol>
        </Card>
      )}
      </div>
    </>
  );
}

/* ---------- Settings ---------- */
function Settings({ data, account, role, profile }) {
  return (
    <>
      <div className="two">
      <Card title="Account">
        <dl className="kv">
          <dt>Account type</dt><dd>{profile.type === "company" ? `Company: ${profile.org}` : "Individual"}</dd>
          <dt>Name</dt><dd>{profile.name}</dd>
          <dt>Wallet</dt><dd><code>{account}</code></dd>
          <dt>Your role on the vault</dt><dd>{role}</dd>
        </dl>
      </Card>
      <Card title="Blockchain">
        <dl className="kv">
          <dt>Network</dt><dd>Avalanche Fuji testnet (chain 43113)</dd>
          <dt>Vault contract</dt><dd><a href={`${EXPLORER}/address/${VAULT}`} target="_blank" rel="noreferrer"><code>{VAULT}</code> ↗</a></dd>
          <dt>Owner</dt><dd><code>{data?.owner || "…"}</code></dd>
          <dt>Guardian</dt><dd><code>{data?.guardian || "…"}</code></dd>
          <dt>Gateway</dt><dd><code>{data?.gateway || "…"}</code></dd>
          <dt>Payment mode</dt><dd>{data?.money?.mode === "real" ? "Real Fuji test USDC" : "Simulated (no money moves)"}</dd>
        </dl>
      </Card>
      </div>
    </>
  );
}

export const PAGES = { agent: TryAgent, overview: Overview, approvals: Approvals, agents: Agents, sellers: Sellers, rules: Rules, activity: Activity, settings: Settings };
