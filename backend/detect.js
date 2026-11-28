// Simple attack detection per agent: too many requests, or too many declines, in one minute.
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 6;
const MAX_DECLINES = 3;

// kind = "request" | "decline". Returns a reason string if the agent looks compromised, else null.
export function note(agent, kind, now = Date.now()) {
  const list = kind === "request" ? (agent.reqs ||= []) : (agent.declines ||= []);
  list.push(now);
  while (list.length && now - list[0] > WINDOW_MS) list.shift();
  if (kind === "request" && list.length >= MAX_REQUESTS) return `${list.length} payment requests in 1 minute`;
  if (kind === "decline" && list.length >= MAX_DECLINES) return `${list.length} declined payments in 1 minute`;
  return null;
}

export const recentRequests = (agent, now = Date.now()) => (agent.reqs || []).filter((t) => now - t <= WINDOW_MS).length;
