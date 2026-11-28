import { useCallback, useEffect, useState } from "react";
import { API, FUJI, connectWallet, currentAccounts, currentChain, hasWallet, onWalletChange, short, signText, switchToFuji, vaultTx } from "./wallet.js";
import { PAGES } from "./pages.jsx";

export const Logo = ({ size = 28 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <path d="M16 2 4 7v8c0 7.5 5.1 13.4 12 15 6.9-1.6 12-7.5 12-15V7z" fill="var(--accent)" />
    <path d="M9.5 16.5c2-3.3 4.2-5 6.5-5s4.5 1.7 6.5 5c-2 3.3-4.2 5-6.5 5s-4.5-1.7-6.5-5z" fill="#fff" />
    <circle cx="16" cy="16.5" r="2.4" fill="var(--accent)" />
  </svg>
);

/* ---------- 1. Splash ---------- */
function Splash({ onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 2800); return () => clearTimeout(t); }, [onDone]);
  return (
    <div className="splash" onClick={onDone} role="button" tabIndex={0} aria-label="Heimdal, click to continue" onKeyDown={onDone}>
      <div className="splash-mark"><Logo size={72} /></div>
      <h1 className="splash-word" aria-hidden="true">
        {"Heimdal".split("").map((c, i) => <span key={i} style={{ animationDelay: `${0.5 + i * 0.12}s` }}>{c}</span>)}
      </h1>
      <p className="splash-tag">The guardian between your AI and your money.</p>
    </div>
  );
}

/* ---------- 2. Welcome + sign up / sign in (wallet based, no passwords) ---------- */
const profiles = () => JSON.parse(localStorage.getItem("heimdal.profiles") || "{}");
const saveProfile = (addr, p) => localStorage.setItem("heimdal.profiles", JSON.stringify({ ...profiles(), [addr.toLowerCase()]: p }));

function Auth({ onSignedIn }) {
  const [mode, setMode] = useState("welcome"); // welcome | signup | signin
  const [type, setType] = useState("individual");
  const [form, setForm] = useState({ name: "", org: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function walletSignIn(isSignup) {
    setError(""); setBusy(true);
    try {
      const account = await connectWallet();
      const existing = profiles()[account.toLowerCase()];
      if (!isSignup && !existing) { setMode("signup"); throw new Error("No Heimdal account for this wallet yet. Create one below."); }
      const profile = isSignup ? { type, name: form.name.trim(), org: form.org.trim() } : existing;
      await signText(`Sign in to Heimdal\nAccount: ${account}\nType: ${profile.type}\nTime: ${new Date().toISOString()}`);
      if (isSignup) saveProfile(account, profile);
      localStorage.setItem("heimdal.session", account.toLowerCase());
      onSignedIn();
    } catch (e) { setError(e.shortMessage || e.message); }
    setBusy(false);
  }

  const canSignup = form.name.trim() && (type === "individual" || form.org.trim());

  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="brand-row"><Logo /><b>Heimdal</b></div>
        <h1>Let AI agents pay.<br />Keep your money safe.</h1>
        <p>Your spending rules live in a smart contract on the Avalanche blockchain. Your AI agent can ask to pay, but only the contract decides. Even a hacked agent can't break the rules.</p>
        <ul className="auth-points">
          <li><b>On-chain rules</b>Daily limits, approved sellers, emergency freeze.</li>
          <li><b>AI risk checks</b>Unusual payments are held until you approve.</li>
          <li><b>Public proof</b>Every decision is recorded on Avalanche.</li>
        </ul>
      </aside>

      <main className="auth-main">
        <div className="auth-card">
          {mode === "welcome" && (
            <>
              <h2>Welcome to Heimdal</h2>
              <p className="muted">Sign in with your crypto wallet. No password needed.</p>
              <button className="btn primary block" onClick={() => setMode("signup")}>Create an account</button>
              <button className="btn block" onClick={() => setMode("signin")}>I already have an account</button>
            </>
          )}

          {mode === "signup" && (
            <>
              <button className="link back" onClick={() => setMode("welcome")}>← Back</button>
              <h2>Create your account</h2>
              <fieldset className="choice">
                <legend className="label">I am signing up as</legend>
                {[["individual", "An individual", "Protect your own AI assistant"], ["company", "A company", "Protect your team's AI agents"]].map(([v, t, d]) => (
                  <label key={v} className={`choice-card ${type === v ? "on" : ""}`}>
                    <input type="radio" name="type" value={v} checked={type === v} onChange={() => setType(v)} />
                    <b>{t}</b><span>{d}</span>
                  </label>
                ))}
              </fieldset>
              {type === "company" && (
                <label className="field"><span className="label">Company name</span>
                  <input value={form.org} onChange={(e) => setForm({ ...form, org: e.target.value })} placeholder="e.g. Acme Labs" /></label>
              )}
              <label className="field"><span className="label">Your name</span>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ilsa" /></label>
              <button className="btn primary block" disabled={!canSignup || busy} onClick={() => walletSignIn(true)}>
                {busy ? "Check your wallet…" : "Connect wallet and create account"}
              </button>
              <p className="hint">MetaMask will ask you to connect and to sign a message. Signing is free and proves the wallet is yours.</p>
            </>
          )}

          {mode === "signin" && (
            <>
              <button className="link back" onClick={() => setMode("welcome")}>← Back</button>
              <h2>Sign in</h2>
              <p className="muted">Use the same wallet you signed up with.</p>
              <button className="btn primary block" disabled={busy} onClick={() => walletSignIn(false)}>{busy ? "Check your wallet…" : "Sign in with MetaMask"}</button>
              <p className="hint">New here? <button className="link" onClick={() => setMode("signup")}>Create an account</button></p>
            </>
          )}

          {!hasWallet() && <p className="alert error">No wallet detected. Install MetaMask in Chrome, then refresh this page.</p>}
          {error && <p className="alert error" role="alert">{error}</p>}
        </div>
      </main>
    </div>
  );
}

/* ---------- 3. The app shell ---------- */
const NAV = [
  ["overview", "Overview"], ["agent", "Try the agent"], ["approvals", "Approvals"], ["agents", "AI agents"], ["sellers", "Sellers"],
  ["rules", "Rules"], ["activity", "Activity"], ["settings", "Settings"],
];

function Shell({ account, onSignOut }) {
  const [page, setPage] = useState(location.hash.slice(2) || "overview");
  const [data, setData] = useState(null);
  const [offline, setOffline] = useState(false);
  const [chain, setChain] = useState(FUJI);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState("");
  const [confirmFreeze, setConfirmFreeze] = useState(false);
  const profile = profiles()[account] || { type: "individual", name: "" };

  useEffect(() => { const f = () => setPage(location.hash.slice(2) || "overview"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  useEffect(() => {
    const load = () => fetch(`${API}/overview`).then((r) => r.json()).then((d) => { setData(d); setOffline(false); }).catch(() => setOffline(true));
    load(); const id = setInterval(load, 3000); return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const check = async () => {
      setChain(await currentChain());
      const [a] = await currentAccounts();
      if (!a || a.toLowerCase() !== account) onSignOut(); // wallet switched or locked: sign out for safety
    };
    check(); return onWalletChange(check);
  }, [account, onSignOut]);
  useEffect(() => { if (toast?.kind !== "info") { const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); } }, [toast]);

  const role = !data?.owner ? "…" : account === data.owner.toLowerCase() ? "Owner" : account === data.guardian?.toLowerCase() ? "Guardian" : "Viewer";
  const canOwn = role === "Owner", canGuard = role === "Owner" || role === "Guardian";

  // Shared helpers passed to every page.
  const tx = async (fn, args, label) => {
    setBusy(fn);
    try {
      const hash = await vaultTx(fn, args, () => setToast({ kind: "info", text: `${label}: waiting for the blockchain to confirm…` }));
      setToast({ kind: "ok", text: `${label} confirmed on Avalanche.`, hash });
      setBusy(""); return true;
    } catch (e) { setToast({ kind: "error", text: `${label} failed: ${e.shortMessage || e.reason || e.message}` }); setBusy(""); return false; }
  };
  const admin = async (action, target, label) => {
    setBusy(`${action}:${target}`);
    try {
      const ts = Date.now();
      const signature = await signText(`Heimdal:${action}:${target}:${ts}`);
      const r = await fetch(`${API}/admin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, target, ts, signature }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      setToast({ kind: "ok", text: `${label} done.${j.result ? ` Result: ${j.result}.` : ""}` });
    } catch (e) { setToast({ kind: "error", text: `${label} failed: ${e.shortMessage || e.message}` }); }
    setBusy("");
  };
  const go = (p) => { location.hash = `/${p}`; };
  const ctx = { data, account, role, canOwn, canGuard, tx, admin, busy, go, setToast, profile };
  const Page = PAGES[page] || PAGES.overview;
  const pending = (data?.holds || []).filter((h) => h.status === "pending").length;
  const frozen = data?.status?.frozen;

  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <div className="brand-row"><Logo /><b>Heimdal</b></div>
        <ul>
          {NAV.map(([id, label]) => (
            <li key={id}><a href={`#/${id}`} aria-current={page === id ? "page" : undefined}>{label}{id === "approvals" && pending > 0 && <span className="count">{pending}</span>}</a></li>
          ))}
        </ul>
        <div className="me">
          <b>{profile.type === "company" ? profile.org : profile.name || "You"}</b>
          <span className="muted">{profile.type === "company" ? `${profile.name} · Company` : "Individual"}</span>
          <button className="link" onClick={onSignOut}>Sign out</button>
        </div>
      </nav>

      <div className="content">
        <header className="topbar">
          <h1>{NAV.find(([id]) => id === page)?.[1] || "Overview"}</h1>
          <div className="top-right">
            {chain === FUJI ? <span className="chip ok"><i className="dot" />Avalanche Fuji</span>
              : <button className="chip bad" onClick={switchToFuji}>Wrong network: switch to Fuji</button>}
            <span className="chip" title={account}>{short(account)} · {role}</span>
            {frozen ? (
              <button className="btn" disabled={role !== "Guardian" || !!busy} title={role !== "Guardian" ? "Only the guardian wallet can unfreeze" : ""}
                onClick={() => tx("unfreeze", [], "Unfreeze")}>Unfreeze</button>
            ) : (
              <button className="btn danger" disabled={!canGuard || !!busy} title={!canGuard ? "Only the owner or guardian can freeze" : ""} onClick={() => setConfirmFreeze(true)}>Emergency freeze</button>
            )}
          </div>
        </header>

        {offline && <div className="banner error">Can't reach the Heimdal gateway at {API}. Start the backend with <code>node server.js</code>.</div>}
        {data?.syncError && <div className="banner warn">Blockchain sync problem: {data.syncError}</div>}
        {frozen && <div className="banner error"><b>The vault is frozen.</b> Every payment is blocked until the guardian unfreezes it.</div>}
        {role === "Viewer" && data && <div className="banner warn">This wallet is not the vault owner or guardian, so you can view but not change anything.</div>}

        <main className="page"><Page {...ctx} /></main>
      </div>

      {confirmFreeze && (
        <div className="modal-bg" onClick={() => setConfirmFreeze(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="fz" onClick={(e) => e.stopPropagation()}>
            <h2 id="fz">Freeze all payments?</h2>
            <p>Every AI agent payment will be blocked on the blockchain right away. Only the guardian wallet can unfreeze.</p>
            <div className="row-end">
              <button className="btn" autoFocus onClick={() => setConfirmFreeze(false)}>Cancel</button>
              <button className="btn danger" onClick={async () => { setConfirmFreeze(false); await tx("freeze", [], "Freeze"); }}>Freeze now</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.kind}`} role="status" aria-live="polite">
          {toast.text}{toast.hash && <> <a href={`https://testnet.snowtrace.io/tx/${toast.hash}`} target="_blank" rel="noreferrer">View proof ↗</a></>}
          <button className="link" aria-label="Dismiss" onClick={() => setToast(null)}>✕</button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [splash, setSplash] = useState(!sessionStorage.getItem("heimdal.seenSplash"));
  const [account, setAccount] = useState(null);
  const [checked, setChecked] = useState(false);

  // Restore a session only if the same wallet is still connected.
  useEffect(() => {
    currentAccounts().then(([a]) => {
      const s = localStorage.getItem("heimdal.session");
      if (a && s && a.toLowerCase() === s && profiles()[s]) setAccount(s);
      setChecked(true);
    }).catch(() => setChecked(true));
  }, []);

  const endSplash = useCallback(() => { sessionStorage.setItem("heimdal.seenSplash", "1"); setSplash(false); }, []);
  const signOut = useCallback(() => { localStorage.removeItem("heimdal.session"); setAccount(null); location.hash = ""; }, []);

  if (splash) return <Splash onDone={endSplash} />;
  if (!checked) return null;
  if (!account) return <Auth onSignedIn={() => setAccount(localStorage.getItem("heimdal.session"))} />;
  return <Shell account={account} onSignOut={signOut} />;
}
